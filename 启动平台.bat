@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1
if exist ".venv\ok.txt" goto run
set PY=
for %%P in ("python" "py -3") do (
  if not defined PY (
    %%~P -c "import sys; sys.exit(sys.version_info < (3,10))" >nul 2>nul && set "PY=%%~P"
  )
)
if not defined PY (
  echo 没有找到 Python 3.10 或更高版本。请到 https://www.python.org/downloads/ 下载安装，安装时勾选 Add Python to PATH，然后重新双击本文件。
  start "" https://www.python.org/downloads/
  pause
  exit /b 1
)
echo 第一次启动，正在安装所需组件，需要联网，大约几分钟……
%PY% -m venv .venv || goto bad
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple || ".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt || goto bad
echo ok> ".venv\ok.txt"
:run
".venv\Scripts\python.exe" server.py
pause
exit /b 0
:bad
echo 安装失败，请检查网络后重新双击本文件。
pause
exit /b 1
