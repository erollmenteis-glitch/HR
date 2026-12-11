@echo off
cd /d "%~dp0"
title ZKBio attendance sync - keep this window open
where node >nul 2>nul || (echo Node.js is not installed. Download the LTS version from https://nodejs.org and run this file again. & pause & exit /b 1)
node zkbio-sync.js
pause
