#!/usr/bin/env bash
# Abre la app en http://localhost:8888 para probar antes de hacer push (ver servidor-local.py).
cd "$(dirname "$0")" && exec python3 servidor-local.py "$@"
