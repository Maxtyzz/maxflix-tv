#!/usr/bin/env bash
# Gera MaxFlix-TV-Setup.exe (Windows 10/11 x64) a partir do Linux.
# Requer: .NET SDK 8 em ~/workspace/tools/dotnet e makensis (NSIS).
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/workspace/tools/dotnet:$PATH"
export DOTNET_CLI_HOME="${DOTNET_CLI_HOME:-$HOME/workspace/tools/home}"
export TMPDIR="${TMPDIR:-$HOME/workspace/tools/tmp}"
export NUGET_PACKAGES="${NUGET_PACKAGES:-$HOME/workspace/tools/nuget}"
export DOTNET_NOLOGO=1

dotnet run --project MaxFlixTV.Tests
rm -rf publish
dotnet publish MaxFlixTV.Windows -c Release -o publish
# So x64: fora win-x86/arm64 do LibVLC e simbolos de depuracao.
rm -rf publish/libvlc/win-x86 publish/libvlc/win-arm64 publish/*.pdb
cp -r licenses publish/licenses
# Bootstrapper oficial do runtime WebView2 (binario nao vai no repo).
[ -f installer/MicrosoftEdgeWebview2Setup.exe ] || curl -sSL -o installer/MicrosoftEdgeWebview2Setup.exe "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
makensis installer/MaxFlixTV.nsi
sha256sum MaxFlix-TV-Setup.exe
ls -lh MaxFlix-TV-Setup.exe
