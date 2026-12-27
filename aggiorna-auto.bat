@echo off
rem Aggiorna il sito senza chiedere il messaggio di commit (usato da Claude)
cd /d "%~dp0"
git add .
git commit -m "Aggiornamento automatico (Claude)"
git push origin main
