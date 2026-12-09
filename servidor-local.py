#!/usr/bin/env python3
"""Prueba la app en http://localhost:8888 sin publicar en Netlify (no gasta créditos).

Uso:
  ./probar-local.sh               datos reales: Firebase + barreras Safe Card (si hay clave)
  ./probar-local.sh --demo        Firebase en modo demo: avisos y flota solo en este navegador,
                                  no se ven en las pantallas reales
  ./probar-local.sh --simulado    barreras simuladas en vez de Safe Card
  ./probar-local.sh --puerto 9000

Clave de Safe Card: crear el archivo .env.local (no se sube a GitHub) con la línea
  SAFECARD_API_KEY=sk_ext_...
Sin clave, las barreras se simulan.
"""
import argparse
import functools
import http.server
import json
import os
import random
import re
import time
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
API = "https://www.cccsafe.cl/api/v1/viajes/porteo"
CENTRO = "COQUIMBO"
HORAS_ATRAS = 72  # igual que netlify/functions/recinto.mjs
CACHE_SEG = 60

args = None
cache = {"t": 0, "body": None}


def leer_clave():
    clave = os.environ.get("SAFECARD_API_KEY")
    env = RAIZ / ".env.local"
    if not clave and env.exists():
        for linea in env.read_text(encoding="utf-8").splitlines():
            k, _, v = linea.partition("=")
            if k.strip() == "SAFECARD_API_KEY":
                clave = v.strip().strip('"').strip("'")
    return clave or None


def a_ms(fecha):
    """Fecha ISO de Safe Card (UTC) a milisegundos."""
    d = datetime.fromisoformat(fecha.replace("Z", "+00:00"))
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return int(d.timestamp() * 1000)


def safecard(clave):
    """Mismo resultado que la función de Netlify: [{placa, tipo, fecha}]."""
    desde = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - HORAS_ATRAS * 3600))
    eventos = []
    for page in range(5):
        q = urllib.parse.urlencode(
            {"desde": desde, "centro_id": CENTRO, "page": page, "page_size": 1000}
        )
        req = urllib.request.Request(f"{API}?{q}", headers={"X-Api-Key": clave})
        with urllib.request.urlopen(req, timeout=15) as r:
            d = json.load(r)
        for e in d.get("data") or []:
            placa = re.sub(r"[^A-Z0-9]", "", str(e.get("license_plate") or e.get("placa") or "").upper())
            tipo = e.get("movement_type")
            fecha = e.get("fecha_evento")
            if placa and fecha and tipo in ("in", "out"):
                ms = a_ms(fecha)
                eventos.append({"placa": placa, "tipo": tipo, "fecha": ms})
        if not d.get("has_more"):
            break
    return sorted(eventos, key=lambda e: e["fecha"])


def simulados():
    """Barreras de mentira: recargues de las últimas 12 h, uno recargando y uno estacionado."""
    rnd = random.Random(int(time.time() // 3600))
    M = 60_000
    # Redondeado a 10 min: las horas de entrada no cambian entre consultas (así la ✕ del CD se puede probar).
    ahora = int(time.time() // 600 * 600 * 1000)
    ev = []
    placas = ["JLJH60", "JTYC67", "KGBR55", "RRWP46", "JWZY79", "LDBF40", "VGRJ95", "RJPK19", "KTCP84", "JTYC69"]
    for p in placas:
        t = ahora - rnd.randint(11 * 60, 13 * 60) * M
        while t < ahora - 40 * M:
            d = rnd.choice([22, 28, 31, 35, 38, 52, 61]) * M
            ev.append({"placa": p, "tipo": "in", "fecha": t})
            if t + d < ahora:
                ev.append({"placa": p, "tipo": "out", "fecha": t + d})
            t += d + rnd.randint(120, 300) * M
    ev.append({"placa": "JLJH60", "tipo": "in", "fecha": ahora - 12 * M})  # recargando ahora
    ev.append({"placa": "GZBR52", "tipo": "in", "fecha": ahora - 5 * 60 * M})  # estacionado
    return sorted(ev, key=lambda e: e["fecha"])


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")  # ver siempre la última versión de los archivos
        super().end_headers()

    def responder(self, status, body, tipo="application/json; charset=utf-8"):
        data = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        ruta = urllib.parse.urlparse(self.path).path
        if ruta == "/api/recinto":
            return self.recinto()
        if ruta == "/js/config.js" and args.demo:
            texto = (RAIZ / "js/config.js").read_text(encoding="utf-8")
            texto = re.sub(r"firebase:\s*\{.*?\n  \},", "firebase: null,", texto, count=1, flags=re.S)
            return self.responder(200, texto, "text/javascript; charset=utf-8")
        return super().do_GET()

    def recinto(self):
        if args.simulado or not args.clave:
            return self.responder(200, json.dumps({"centro": CENTRO, "simulado": True, "eventos": simulados()}))
        if not cache["body"] or time.time() - cache["t"] > CACHE_SEG:
            try:
                ev = safecard(args.clave)
                cache.update(t=time.time(), body=json.dumps({"centro": CENTRO, "generado": int(time.time() * 1000), "eventos": ev}))
            except Exception as err:  # noqa: BLE001
                return self.responder(502, json.dumps({"error": f"No se pudo consultar Safe Card: {err}"}))
        return self.responder(200, cache["body"])

    def log_message(self, fmt, *a):
        # Mostrar solo las consultas a las barreras y los errores (salvo el favicon, que no existe).
        msg = fmt % a
        if "favicon.ico" in self.path:
            return
        if "/api/recinto" in msg or fmt.startswith("code"):
            super().log_message("%s", msg)


def main():
    global args
    p = argparse.ArgumentParser(description="Servidor local de prueba")
    p.add_argument("--demo", action="store_true", help="Firebase en modo demo (no toca los datos reales)")
    p.add_argument("--simulado", action="store_true", help="barreras simuladas en vez de Safe Card")
    p.add_argument("--puerto", type=int, default=8888)
    p.add_argument("--no-abrir", action="store_true", help="no abrir el navegador")
    args = p.parse_args()
    args.clave = leer_clave()

    url = f"http://localhost:{args.puerto}/"
    print(f"\n  App local: {url}")
    print("  Firebase: " + ("DEMO (solo este navegador)" if args.demo else "REAL (los avisos se ven en las pantallas reales)"))
    print("  Barreras: " + ("SIMULADAS" if args.simulado or not args.clave else "Safe Card real (cada 60 s)"))
    if not args.clave and not args.simulado:
        print("            (sin clave: crea .env.local con SAFECARD_API_KEY=... para usar las reales)")
    print("  Los cambios en los archivos se ven al recargar la página. Ctrl+C para cerrar.\n")

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", args.puerto), functools.partial(Handler, directory=str(RAIZ)))
    if not args.no_abrir:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n  Servidor cerrado.")


if __name__ == "__main__":
    main()
