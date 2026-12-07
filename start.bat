@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 家庭书房启动中，浏览器将打开 http://localhost:8090
node server.js
pause
