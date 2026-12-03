@echo off
REM Abre la app en http://localhost:8888 para probar antes de hacer push.
cd /d "%~dp0"
python servidor-local.py %*
pause
