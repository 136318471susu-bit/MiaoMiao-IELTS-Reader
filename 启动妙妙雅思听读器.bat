@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo 尚未安装依赖。请先在此目录运行 npm install
  pause
  exit /b 1
)
start "" cmd /c "timeout /t 2 >nul && start http://127.0.0.1:5173/MiaoMiao-IELTS-Reader/"
npm.cmd run dev -- --host 0.0.0.0
