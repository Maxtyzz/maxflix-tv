; MaxFlix TV Desktop — instalador Windows 10/11 x64 (NSIS, compila no Linux).
; Instalacao por usuario, sem pedir administrador. Nao exige VLC instalado:
; o LibVLC vai embutido. WebView2: se faltar, instala o runtime oficial
; da Microsoft (bootstrapper incluido) em silencio.
Unicode True
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define APPNAME "MaxFlix TV"
!define APPVERSION "1.0.1"
!define PUBLISHER "MaxFlix TV"
!define EXENAME "MaxFlixTV.exe"

Name "${APPNAME} ${APPVERSION}"
OutFile "..\MaxFlix-TV-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\MaxFlixTV"
InstallDirRegKey HKCU "Software\MaxFlixTV" "InstallDir"
Icon "..\MaxFlixTV.Windows\maxflix.ico"
UninstallIcon "..\MaxFlixTV.Windows\maxflix.ico"
VIProductVersion "1.0.1.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileVersion" "${APPVERSION}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "Instalador do MaxFlix TV para Windows"

Page directory
Page instfiles
UninstPage instfiles

Section "MaxFlix TV" SecMain
  SetOutPath "$INSTDIR"
  ; Fecha a versao anterior se estiver aberta (atualizacao por cima).
  nsExec::ExecToLog 'taskkill /IM ${EXENAME} /F'
  Sleep 600
  File /r "..\publish\*.*"
  SetOutPath "$INSTDIR\licenses"
  File "..\licenses\*.*"
  SetOutPath "$INSTDIR"

  ; Runtime WebView2 (ja vem no Windows 11 e no 10 atualizado).
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $0 "" 0 webview_ok
  ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp $0 "" 0 webview_ok
  DetailPrint "Instalando o runtime WebView2 da Microsoft..."
  File "/oname=$TEMP\MicrosoftEdgeWebview2Setup.exe" "MicrosoftEdgeWebview2Setup.exe"
  ExecWait '"$TEMP\MicrosoftEdgeWebview2Setup.exe" /silent /install'
  Delete "$TEMP\MicrosoftEdgeWebview2Setup.exe"
  webview_ok:

  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  WriteRegStr HKCU "Software\MaxFlixTV" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaxFlixTV" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaxFlixTV" "DisplayVersion" "${APPVERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaxFlixTV" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaxFlixTV" "UninstallString" "$INSTDIR\Desinstalar.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaxFlixTV" "DisplayIcon" "$INSTDIR\${EXENAME}"
  CreateShortcut "$DESKTOP\MaxFlix TV.lnk" "$INSTDIR\${EXENAME}"
  CreateDirectory "$SMPROGRAMS\MaxFlix TV"
  CreateShortcut "$SMPROGRAMS\MaxFlix TV\MaxFlix TV.lnk" "$INSTDIR\${EXENAME}"
  CreateShortcut "$SMPROGRAMS\MaxFlix TV\Desinstalar.lnk" "$INSTDIR\Desinstalar.exe"
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'taskkill /IM ${EXENAME} /F'
  Sleep 600
  RMDir /r "$INSTDIR"
  Delete "$DESKTOP\MaxFlix TV.lnk"
  RMDir /r "$SMPROGRAMS\MaxFlix TV"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaxFlixTV"
  DeleteRegKey HKCU "Software\MaxFlixTV"
  ; Login/dados em %LocalAppData%\MaxFlixTV ficam (reinstalar mantem a conta).
SectionEnd
