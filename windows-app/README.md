# MaxFlix TV Desktop (Windows 10/11 x64) — LibVLC

App nativo Windows que resolve a falha de reprodução no navegador desktop,
com a mesma experiência do APK Android.

## Arquitetura (escolha: C#/.NET + LibVLCSharp, não Electron)

- **WPF (.NET 8) + LibVLCSharp.WPF + VideoLAN.LibVLC.Windows 3.0.24**:
  o LibVLC roda **embutido na janela** (não abre o VLC externo), com
  HLS/M3U8, MPEG-TS, MP4, MKV, H.264/H.265/AAC, aceleração de hardware
  (`--avcodec-hw=any`), qualidade adaptativa da fonte, buffer de rede
  enxuto (3s) e um player só por vez (troca de canal libera a mídia).
- **WebView2 com o site oficial** (`https://maxtyzz.github.io/maxflix-tv/`):
  mesmo Supabase, login, catálogo, canais por categoria, filmes, séries,
  animes, favoritos, EPG, pesquisa, assinatura e Mercado Pago (Pix/cartão)
  do site/APK. **Nenhum segundo banco, nenhum plano/preço novo** — quem já
  assina entra com a mesma conta, sem pagar de novo.
- **Ponte idêntica à do APK**: o site chama `window.MaxFlixNative.play(json)`
  e o app toca no LibVLC direto do PC (sem CORS/mixed content), com
  Referer/User-Agent da fonte, rota direta primeiro e proxy assinado como
  reserva, troca automática de fonte, reconexão em live e erro real
  registrado em `%LocalAppData%\MaxFlixTV\logs\player.log` (sem query de
  link assinado). Troca de canal direto na lista esquerda, sem voltar
  para a guia — igual ao APK.
- Controles: play/pause, volume/mudo, seek (filme/série), áudio, legendas,
  tela cheia, lista de canais; teclado (espaço, setas, F, M, L, Esc,
  PageUp/PageDown) e mouse. Logo do canal/título brilhando no carregamento.
- **Atualização**: ao abrir, consulta o GitHub Releases do repositório e
  avisa com botão de download quando há versão nova.
- Leve para PC modesto (8 GB, RX 580 / Intel HD 620): self-contained,
  instalação por usuário sem administrador, um player por vez, imagens e
  catálogo são os do site (cache/paginação existentes).

Electron foi descartado: não há binding LibVLC mantido para ele (wcjs está
abandonado) e o runtime é mais pesado que WPF+WebView2.

## Distribuição

- `MaxFlix-TV-Setup.exe` (NSIS, LZMA): instala em
  `%LocalAppData%\Programs\MaxFlixTV`, cria atalhos, inclui o LibVLC
  (sem exigir VLC instalado) e, se faltar, instala o runtime WebView2
  oficial da Microsoft em silêncio. Licenças em `licenses/`
  (LibVLC LGPL v2.1+, DLLs substituíveis em `libvlc\win-x64`).
- Publicação: GitHub Releases do `Maxtyzz/maxflix-tv` (asset
  `MaxFlix-TV-Setup.exe`, tag `windows-vX.Y.Z`) + card Windows na guia
  Download do site com versão, tamanho e SHA-256.

## Build (a partir do Linux)

```bash
bash build.sh   # testes + publish win-x64 + instalador + SHA-256
```

Requer .NET SDK 8 em `~/workspace/tools/dotnet` e `makensis` (NSIS).

## Testes

- `MaxFlixTV.Tests`: lógica de rotas do payload (direto→proxy, Referer/UA,
  canais), comparação de versão e log sem query — roda no Linux.
- Motor LibVLC: reprodução real de stream público autorizado (HLS/MP4)
  com o LibVLC 3.0.x do sistema.
- **Pendente**: prova no Windows real do usuário (instalar o Setup, entrar
  com a conta vitalícia e tocar History/canal que falhava no navegador).
  Sem essa prova, não declarar 100%.
