@echo off
python "%~dp0orchard.py" inventory
if errorlevel 1 pause
