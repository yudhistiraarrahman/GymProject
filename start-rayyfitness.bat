@echo off
title RayyFitness Digital Membership Server
cd /d "%~dp0"

set "NODE_EXE=node"
where node >nul 2>nul
if errorlevel 1 (
  if exist "C:\Program Files\nodejs\node.exe" (
    set "NODE_EXE=C:\Program Files\nodejs\node.exe"
  ) else (
    echo [ERROR] Node.js tidak ditemukan. Pastikan Node.js sudah terinstall.
    pause
    exit /b 1
  )
)

echo ==================================================
echo   RayyFitness - Digital Membership & QR Check-In
echo ==================================================
echo Menjalankan server di http://localhost:3000 ...
echo Tutup jendela ini jika ingin mematikan server.
echo.

start "" http://localhost:3000
"%NODE_EXE%" server.js
pause
