# INVENTRA AI - Windows Local Development Startup Script
param(
    [string]$MySqlDataDir = "c:\Users\Maadhav\stockwise-mysql-data",
    [string]$PythonExe = "C:\Users\Maadhav\AppData\Roaming\uv\python\cpython-3.12-windows-x86_64-none\python.exe"
)

$Root = Split-Path -Parent $PSScriptRoot
Write-Host "Starting INVENTRA AI from $Root..." -ForegroundColor Cyan

# 1. Start MySQL 8.4 if port 3306 is not already listening
$mysqlListening = Test-NetConnection -ComputerName 127.0.0.1 -Port 3306 -WarningAction SilentlyContinue | Select-Object -ExpandProperty TcpTestSucceeded
if (-not $mysqlListening) {
    $mysqld = "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqld.exe"
    if (Test-Path $mysqld) {
        Write-Host "Starting local MySQL 8.4 server..." -ForegroundColor Yellow
        Start-Process -FilePath $mysqld -ArgumentList "--datadir=`"$MySqlDataDir`"","--port=3306","--bind-address=127.0.0.1" -WindowStyle Minimized
        Start-Sleep -Seconds 3
    } else {
        Write-Warning "mysqld.exe not found at default path. Ensure MySQL 8+ is running on port 3306."
    }
}

# 2. Start FastAPI Backend
$BackendDir = Join-Path $Root "backend"
Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Green
Start-Process -FilePath "powershell" -ArgumentList "-NoExit","-Command","`$env:PYTHONPATH='$BackendDir\.packages;$BackendDir'; Set-Location '$BackendDir'; & '$PythonExe' run_dev.py"

# 3. Start Vite React Frontend
$FrontendDir = Join-Path $Root "frontend"
Write-Host "Starting Vite frontend on http://localhost:5173 ..." -ForegroundColor Green
Start-Process -FilePath "powershell" -ArgumentList "-NoExit","-Command","`$env:Path='C:\Program Files\nodejs;' + `$env:Path; Set-Location '$FrontendDir'; npm.cmd run dev"

Write-Host "Open http://localhost:5173 in your browser." -ForegroundColor Cyan
