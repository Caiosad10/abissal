# Notas de processo — ABISSAL

Registro feito depois da entrega, em 17/12/2026. A ideia não é vender o resultado de novo: é guardar o que custou, o que funcionou e o que eu faria diferente na próxima vez.

## O que custou mais

O código saiu rápido. O que consumiu tempo de verdade foi **iterar olhando a tela**: rodar a página, capturar uma screenshot, comparar com o que eu tinha na cabeça, achar o defeito e repetir.

Os quatro defeitos que mais custaram:

1. **A largura do título do hero.** A primeira medida (`24.4vw`) olhava a caixa do container, não a largura real das letras. O título parecia menor do que devia. Funcionou com `32vw`; em viewport baixa, o limite virou `min(32vw, 58vh)` para o hero não estourar em um card 1200×630.
2. **O mobile de 390 px que virava 406 px.** Eram duas causas somadas: o número decorativo `zone__ghost` vazando para a direita sem clip, e o canvas dimensionado com `innerWidth` (que inclui a barra de rolagem) em vez de `clientWidth`. A página só parecia quebrada depois de medir `scrollWidth`; o screenshot sozinho não denunciava.
3. **O HUD de profundidade em cima da legenda no celular.** O painel fixo repetia a informação que o texto e os fatos já davam e atrapalhava a leitura. No toque, ele virou uma pílula discreta no cabeçalho.
4. **Coisas que só aparecem olhando:** a emenda do gradiente do cabeçalho no topo do hero; o diário com `columns` caindo em duas colunas e deixando a terceira vazia; o manifesto que apagava a última linha cedo demais; o HUD encostando nos CTAs do finale; a pressão do HUD (1.088 atm) discordando do texto (1.094 atm).

Fora da tela, o outro custo foi **QA**. Sem Playwright, escrevi dois scripts CDP na mão (`shot.mjs` para capturar, `qa.mjs` para o roteiro). O roteiro final tem 62 verificações. No fim passou direto; o que deu trabalho foi montá-lo, inclusive depurar teste errado — eu esperava 43 caracteres numa frase que tinha 42.

## O que funcionou e vale repetir

- **Um único loop de `requestAnimationFrame` lê `scrollY` e distribui o estado**: progresso, HUD, cores de destaque e canvas. O CSS de cada zona usa uma variável `--p`; nada de sequestrar a rolagem nativa.
- **Conteúdo visível por padrão e animação como melhoria.** O estado final das letras do hero é o estado padrão; os elementos abaixo da dobra só são escondidos depois que o JavaScript os observa. Se a animação não existir, o texto continua lá.
- **`prefers-reduced-motion` com caminho próprio**: sem loop contínuo, sem transições, canvas estático, HUD ainda atualizando. Não é só desligar a duração de tudo no fim.
- **Canvas com DPR limitado a 2**, contagem de partículas proporcional à área e área de desenho em `clientWidth`.
- **QA que mede, não que acredita**: overflow horizontal em cada capítulo, opacidade do conteúdo, texto do HUD no centro de cada zona, clique real para destravar o Web Audio, envio de `<img onerror>` para provar que o diário trata visitante como texto. Resultado final: 15/15 testes de API e 62/62 verificações (1440×900, 390×844 com toque emulado, reduced motion), zero erros de console.
- **Fallback explícito:** no GitHub Pages, onde não existe `/api/diary`, a página detecta o 404, avisa que está em modo vitrine e guarda as linhas no `localStorage`. Com `node server.mjs`, o diário é compartilhado e usa a API de verdade.
- **Publicar no começo do fim**: o deploy no GitHub Pages levou uns 24 s; ter o endereço desde cedo permitiu testar o fallback no ar, não só no localhost.

## O que deu errado — e a lição

- **Não testei o meu próprio harness de QA com um teste que falhava de propósito antes de confiar nele.** O primeiro `42/43` apareceu só porque a asserção estava errada; teria sido mais rápido se eu tivesse conferido a expectativa contra a frase primeiro.
- **Confiei em número redondo onde precisava de fonte.** A versão original dizia "mais de 80% do oceano não mapeado". A página atual da NOAA fala em ~70% de superfície oceânica e 28,7% do assoalho mapeado em alta resolução (abril/2026). O texto final passou a dizer isso. Lição: dado numérico só entra depois de abrir a fonte; se a fonte mudou, o copy muda junto.
- **Só testei Chrome headless e iPhone emulado.** Não houve Safari real, Firefox, nem medição de FPS em GPU de verdade. Um bug de `backdrop-filter` ou de `100svh` no iOS não apareceria nesses testes. O próximo passo é preview no aparelho real e um perfil de desempenho.
- **Tive a ideia de um "diretor de arte" tarde.** O QA prova fatos ("não vazou", "o título está dentro da tela"), não diz "essa hierarquia está sem graça". Na próxima vez, vale variar três direções de hero antes de escolher uma e gerar um pequeno júri de screenshots.
- **O crédito de perfil ficou misturado com o trabalho de código.** Ajustar o README do perfil foi rápido; tentar alterar a bio por API tomou um 404 porque o token do Git Credential Manager tem escopo de repositório, não de perfil. Não foi um erro de código, foi uma expectativa sobre o que a credencial permitia.

## Números da entrega

- 3 arquivos de produto (`index.html`, `style.css`, `app.js`) + `server.mjs` de 419 linhas. Cerca de 122 KB de código autoral; ~30 KB em gzip.
- 8 famílias de fonte self-hosted em WOFF2, com licenças OFL ao lado. Nenhuma imagem externa: as ilustrações são SVG inline e o oceano vive em canvas.
- Suíte de API: 15/15. QA de experiência: 62/62, em três passadas.
- Deploy: [caiosad10.github.io/abissal](https://caiosad10.github.io/abissal/) · [repositório](https://github.com/Caiosad10/abissal).
