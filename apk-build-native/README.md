# APK MaxFlix TV 1.1.0 — player nativo (ExoPlayer)

Um APK só (celular + Android TV/TV Box), mesmo pacote `br.com.maxflix.tv`
e **mesma chave** do 1.0.1: instala por cima, mantendo o login.

## Como funciona
- Site oficial na WebView (login, guias, catálogo, planos — como no 1.0.1).
- Clicou num canal/filme/série: o site chama `MaxFlixNative.play(json)`
  com as fontes já liberadas pelo servidor (`entregar-material`, que
  confere a assinatura; a lista inteira nunca vai pro aparelho).
- `PlayerActivity` (AndroidX Media3/ExoPlayer 1.11.2) toca **direto do
  aparelho**, sem CORS, sem mixed content (canal HTTP toca) e sem proxy
  no meio. Ordem: URL direta → proxy assinado → próxima fonte vinculada.
  Caiu no meio: tenta de novo na mesma rota, depois troca de fonte sozinho.
- Seek nativo em filme/série (barra + ←/→ 10s no controle), sem baixar,
  D-pad, PiP, voltar devolve a posição pro site.
- No navegador comum a ponte não existe: o site toca no player web (v69).

## Build
- `./build-manual.sh` — aapt2 + javac + d8 (igual ao 1.0.1), dependências
  Media3 resolvidas do Maven por `resolve_deps.py` pra `manual-deps/`.
  Precisa do build-tools 35.0.0 (o script baixa 1x; o d8 do 34 quebra).
- `./build.sh` — alternativa Gradle (mesmo código); na VM apertada de
  memória o daemon do Gradle morre, por isso o manual é o caminho oficial.
- Saída: `~/workspace/your_files/MaxFlix-TV-1.1.0.apk`, assinado v2+v3.
- Chave: `../apk-build/maxflix-release.keystore` (NUNCA subir pro GitHub).

## Estado (30/12/2026)
- APK 1.1.0 construído e assinado; **sem teste em aparelho real ainda**.
- Ponte no site (cache v70) e `original_url` no `entregar-material`
  prontos localmente — falta publicar o frontend e redeployar a função
  pra valer ponta a ponta. Sem isso, o app abre o site e toca como o
  1.0.1 (a ponte só é chamada pelo site novo).
- Roku não roda APK (canal BrightScript separado, fora deste pacote).
