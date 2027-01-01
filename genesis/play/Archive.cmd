@echo off
python "%~dp0orchard.py" archive
if errorlevel 1 pause
