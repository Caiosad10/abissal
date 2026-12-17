# ABISSAL

> **Uma expedição digital ao ponto mais fundo do oceano.**  
> Role para descer. O oceano faz o resto.

**[Abrir a experiência →](https://caiosad10.github.io/abissal/)**

![ABISSAL — abertura: a palavra gigante em serifa clara sobre feixes de luz descendo pela água escura](docs/hero.png)

**ABISSAL** transforma a rolagem em uma descida de 10.935 metros até a Depressão Challenger, na Fossa das Marianas. Pelo caminho, a luz do Sol acaba, a pressão sobe e alguma coisa continua acesa: **você** — e o plâncton que responde ao seu cursor.

É uma landing page que é também uma história. Uma desculpa para tratar cada pixel, cada frame e cada microinteração como se importassem: transições que seguem o ritmo do scroll, tipografia editorial em três vozes, um oceano desenhado em tempo real e vozes do fundo do mar feitas de silêncio, osciladores e eco.

**Tudo sem um único framework, dependência de runtime ou imagem externa.** HTML, CSS, JS de navegador, Canvas 2D, SVG, Web Audio e um servidor Node em um arquivo só. São ~122 KB de código autoral antes da compressão — cerca de 30 KB em gzip.

---

## O que existe nesta descida

| | |
|---|---|
| **Um oceano vivo** | Fundo, raios de luz, poeira marinha, plâncton, aura e trilha de faíscas desenhados quadro a quadro em Canvas 2D. A cor da água e o brilho mudam conforme a profundidade real da rolagem. |
| **A luz é sua** | Ao mover o cursor pelo escuro, partículas de plâncton a centenas de metros ganham energia, formam um halo e o acompanham. Um clique (no vazio) abre uma onda de contato. No toque, o gesto é “arrastar”. |
| **Descida conduzida pelo scroll** | Quatro zonas — Epipelágica, Crepúsculo, Batipelágica e Abissal — mantêm o palco preso à tela enquanto o texto entra, a arte respira e o número de profundidade sobe. HUD com profundidade, pressão e luz solar; régua lateral de 0 a 10.935 m. |
| **Ilustrações autorais** | Cardume, água-viva, peixe-pescador e sifonóforo: SVGs desenhados do zero, animados com transformações e timings próprios. Nenhum bitmap, nenhum banco de imagens. |
| **Som do abismo** | Web Audio gera ao vivo: drone de três senos graves, ruído marrom filtrado como pressão e pings com eco. O botão *Som* só liga com gesto real; sem arquivos de áudio. |
| **Tipografia com voz** | Instrument Serif (display), Manrope (texto) e JetBrains Mono (instrumentos). Fontes self-hosted em WOFF2, com fallbacks de sistema e sem chamadas a terceiros. |
| **Diário de bordo** | Um guestbook de verdade: o visitante deixa nome e uma linha; o servidor valida, grava e devolve a entrada, que aparece no topo da lista com horário relativo. |
| **Final cinematic** | A descida termina em 10.935 m, com anéis de sonar girando devagar — e um convite para deixar sua linha. |
| **Reduced motion de verdade** | Com `prefers-reduced-motion: reduce`, nenhuma animação roda: o conteúdo aparece estático, o HUD continua atualizando e o canvas vira um quadro fixo. As transições não dependem da entrada para existir. |

![A zona batipelágica com o peixe-pescador, e a luz do cursor acesa sobre os pontos de plâncton](docs/interacao.png)

*Zona 03 · a luz do cursor é desenhada em tempo real — e muda conforme a profundidade.*

![A chegada aos 10.935 metros, com o número gigante e anéis de sonar](docs/hadal.png)

![O diário de bordo: formulário à direita e as primeiras linhas em cartões logo abaixo](docs/diario.png)

*O diário de bordo: o formulário e o servidor são reais; no GitHub Pages, o mesmo componente guarda as linhas localmente.*

---

## Rodar localmente

Só é preciso **Node.js 18+** (testado em Node 24) e um navegador.

```bash
node server.mjs                 # http://localhost:4180
node server.mjs --open          # abre o navegador já na porta 4180
PORT=5000 node server.mjs       # outra porta
```

No Windows (PowerShell), a variável de ambiente se escreve assim:

```powershell
$env:PORT=5000; node server.mjs
```

Para abrir na rede local (celular, iPad):

```powershell
$env:HOST='0.0.0.0'; node server.mjs
```

O servidor mostra os endereços de rede e onde está o arquivo do diário. `Ctrl+C` encerra.

### Diário: dois modos, um mesmo site

- **Com o servidor Node** (`localhost:4180`, ou via LAN), o diário é compartilhado: as entradas novas vão para `var/diary.json`, com nome e horário, e aparecem para todos que abrirem a página naquele servidor.
- **Em hospedagem estática** — como o GitHub Pages — não existe `/api/diary`. A página detecta isso, muda para o *modo vitrine* e guarda as linhas no `localStorage` deste navegador. As entradas de exemplo continuam lá, marcadas como “exemplo”; o texto do modo explica a diferença.

O botão *Som* tem uma terceira via de fallback: se o navegador não suportar Web Audio ou o clique não for um gesto, ele simplesmente não liga. Nada quebra.

---

## Por dentro

Tudo cabe em quatro arquivos de produto mais a documentação:

```text
.
├── index.html            mark-up semântico, SVG inline, conteúdo em PT-BR
├── style.css             tokens, layout, movimento, ilustrações, responsivo, reduced-motion
├── app.js                oceano em canvas, ponteiro, scroll, HUD, som, diário, âncoras
├── server.mjs            HTTP estático + API do diário; nenhuma dependência
├── fonts/                WOFF2 + licenças SIL OFL das três famílias
├── docs/                 capturas do QA visual e do relatório
├── scripts/
│   ├── api.test.mjs      contrato do servidor (test runner nativo do Node)
│   ├── qa.mjs            QA por CDP: desktop, celular, som, luz, diário, reduced motion
│   └── shot.mjs          captura de tela por CDP (ferramenta de desenvolvimento)
├── package.json          só existe para `npm start`, `npm test` e `npm run qa`
└── var/                  diário em JSON (criado sob demanda; fora do Git)
```

### O que cada parte faz

| Arquivo | Detalhes que valem citar |
|---|---|
| `app.js` | **Um único loop de rAF** lê a rolagem via `scrollY` (sem `scroll` listeners para a animação) e distribui o progresso entre UI, HUD, cores de destaque e canvas. A profundidade é interpolada entre âncoras de capítulo — o número grande do HUD e a régua lateral estão sempre de acordo com o ponto do texto. O canvas limita o DPR a 2 e o número de partículas (48–190, por área); a área de desenho usa `clientWidth`, então barras de rolagem não geram overflow. Os sprites de brilho são um só, reaproveitado. |
| `app.js` · UX | As zonas usam `position: sticky` + variável CSS `--p`; nada de sequestrar a rolagem nativa. O manifesto acende palavra por palavra com uma curva que termina de acender antes de a seção soltar. O hero cortina letra a letra com `transform` composto, mas o estado final é o padrão — se a animação não existir, o texto continua lá. `matchMedia('(prefers-reduced-motion)')` tem caminho próprio: sem loop contínuo, sem transições, canvas estático. Ponteiro só liga/desliga o “bloom” aos poucos; toque usa o mesmo caminho. `history.pushState` e `popstate` mantêm âncoras profundas navegáveis: um link para `#zona-1000` cai no ponto legível do capítulo, não no topo de uma seção escondida. |
| `style.css` | Tokens semânticos (cor, tipografia, espaçamentos e easing), um breakpoint estrutural em 900 px (o layout de zonas vira fluxo), além de ajustes finos em 640 e 380. Regras de revelação só valem em `prefers-reduced-motion: no-preference`. A dica de interação troca “mova o cursor” por “toque e arraste” via `@media (hover:none), (pointer:coarse)`. A pílula de profundidade no cabeçalho substitui o HUD grande no toque — testada e corrigida porque, no telefone, o HUD cobria as legendas. O layout de "diário" usa CSS Grid (não colunas), para três cartões ocuparem as três colunas desde a primeira linha. |
| `server.mjs` | HTTP puro com lista branca de estáticos (o servidor não expõe `server.mjs`, `var/` nem scripts), MIME correto, gzip e ETag. Cabeçalhos de segurança incluem CSP restritiva, `nosniff`, `X-Frame-Options: DENY`. A API do diário: valida tipo de conteúdo, lê no máximo 4 KB, valida nome (2–24) e mensagem (2–140) **no servidor**, normaliza espaços e caracteres de controle, protege com honeypot, aplica limite por IP com `Retry-After`, responde 400/413/415/429/201 coerentes. Gravação atômica em `var/diary.json` (arquivo temporário + `rename`), fila serializada de escrita e backup de arquivo corrompido em vez de sobrescrevê-lo. `GET /api/health` é o contrato de vida. |
| `scripts/` | A suíte de API sobe servidores em portas livres e diretórios temporários, testa limites, persiste, reinicia o processo e confirma que os dados voltaram. O QA visual abre o Chrome headless via CDP e simula mouse, toque, scroll e viewport; captura as provas em `screenshots/`; falha se encontrar overflow horizontal, opacidade sumida, contagem errada, texto de visitante virando HTML ou erro de console. Nada de Playwright/Selenium: WebSocket e `Runtime.evaluate` diretos. |

### API (quando o servidor Node está no ar)

| Rota | O que faz |
|---|---|
| `GET /api/health` | `{ ok, service: "abissal", version, node, entries, uptime }` |
| `GET /api/diary` | `${ ok: true, entries, total, saved }` — entradas reais, mais novas primeiro, depois as três de exemplo marcadas com `sample: true`. |
| `POST /api/diary` | Recebe `{ name, message, website? }` em JSON. `201` com `{ ok: true, entry }`. Falhas: `400` (validação), `413` (corpo maior que 4 KB), `415` (sem JSON), `429` (limite por IP, com `Retry-After`). Um `website` preenchido é tratado como robô: `201` e nada é gravado. |

Exemplo:

```bash
curl -s -X POST http://localhost:4180/api/diary \
  -H 'Content-Type: application/json' \
  -d '{"name":"Caio","message":"Desci até o fim e voltei com uma pergunta."}'
```

### Testes e QA

```bash
npm test                                      # 15 testes de contrato da API + servidor
node scripts/qa.mjs http://127.0.0.1:4181     # 62 verificações de experiência (precisa do Chrome em CDP :9333)
```

Resultado desta última execução: **15/15 testes de API** e **62/62 verificações de QA**, nos viewports 1440×900 e 390×844, com toque emulado e com `prefers-reduced-motion: reduce`. O relatório completo (incluindo erros de console e o que cada checagem olhou) está em [`docs/qa-report.json`](docs/qa-report.json).

O QA cobre, entre outras coisas: overflow horizontal em cada capítulo; HUD mostrando exatamente 200, 1.000, 4.000 e 6.000 m no centro das zonas; título dentro da viewport; o conteúdo só aparecer quando deve; a CTA pousando no ponto legível do manifesto; o texto acendendo ao rolar; o clique real em *Som* (via `Input.dispatchMouseEvent`, um gesto de verdade) e o `aria-pressed` correspondente; o HUD sumindo antes dos botões no finale; validação vazia impedindo envio; contador de caracteres; a linha nova aparecendo em primeiro com horário relativo; a persistência real no servidor; o caso `<img onerror>` vindo como texto; e no celular: viewport 390 sem overflow, título cabendo, dica que fala em toque, pílula de profundidade no lugar do HUD, formulário dentro da tela. No modo reduzido: conteúdo visível, letras sem animação, HUD atualizando.

### Acessibilidade e desempenho, por princípio

- **Sem sobreposição escondida**: o conteúdo nunca fica invisível por depender de JavaScript para aparecer; os estados de revelação são adicionados só depois que o script roda, e em `prefers-reduced-motion` não são aplicados.
- **Hierarquia e foco**: um único `h1`, `main` focável, skip link funcional, `nav` rotulada, botões com `aria-pressed` e `aria-label` que trocam com o estado, erros de formulário ligados aos campos por `aria-describedby`, feedback em `role="status"`, lista de diário em `<ol>`.
- **Toque**: alvos mínimos de 44 px (botão de som, CTA, botões do formulário), tipografia e folga pensadas para 390 px, `100svh` em vez de `100vh` para a barra de endereço móvel, dicas adaptadas a `pointer: coarse`.
- **Contraste**: texto principal em branco levemente quente sobre fundos escuros; acentos em tons pastel escolhidos por zona; nenhuma informação depende só de forma ou de cor — a régua tem valores e o HUD tem rótulos.
- **Menos dados**: fontes WOFF2 self-hosted; nenhum rastreador, fonte remota, CDN ou imagem; a página funciona sem rede depois de carregada.
- **Menos movimento**: com reduced motion não há loop contínuo de rAF, transições nem canvas animado; o conteúdo é estático e funcional.

### Limites honestos

- O site foi desenhado para a experiência de rolagem e para o diário. Não há login nem moderação além do limite de taxa e do honeypot; num deploy público de verdade, o diário deveria ganhar moderação, identificação e um banco em vez do JSON local. Como está, ele é adequado a um servidor local e à vitrine estática.
- Os números são aproximações para narrar: 10.935 ± 6 m é a maior profundidade publicada para a Challenger Deep; pressão, temperatura e percentuais foram arredondados e a fórmula do HUD usa 1 atm a cada 10 m. As fontes estão listadas abaixo e linkadas no rodapé.
- O modo estático do diário fica limitado ao navegador do visitante. No GitHub Pages, limpar os dados do site apaga suas linhas locais.

### Fontes dos dados

- [NOAA Ocean Exploration — How much of the ocean has been explored?](https://oceanexplorer.noaa.gov/ocean-fact/explored/) (atualizado em abr/2026): ~70% da superfície da Terra é oceano; 28,7% do assoalho marinho mapeado em alta resolução; mais de 90% do oceano é profundo (>200 m).
- [Wikipedia — Challenger Deep](https://en.wikipedia.org/wiki/Challenger_Deep): profundidade máxima de 10.935 ± 6 m; coordenadas 11°22.4′N, 142°35.5′E.
- [Wikipedia — Deep sea](https://en.wikipedia.org/wiki/Deep_sea): zonas, fim da luz solar, ~1 atm a cada 10 m, temperatura caindo para ~5 °C perto de 1.000 m e bioluminescência.
- Peixes-caracol a mais de 8.000 m e anfípodes hadais: literatura consolidada sobre a fossa das Marianas; os números daqui foram mantidos em ordem de grandeza para não trocar poesia por precisão que não teria fonte no rodapé.

### Créditos e licenças

- Tipografia: **Instrument Serif**, **Manrope** e **JetBrains Mono**, via Google Fonts, sob a SIL Open Font License 1.1. Os arquivos `OFL.txt` de cada família estão em [`fonts/licenses/`](fonts/licenses/).
- Ilustrações, oceano, texto, trilha sonora procedural, código e design: feitos para este projeto. Nenhuma imagem de terceiros.
- O projeto é um experimento de portfólio; não é afiliado à NOAA, à Wikipédia ou a qualquer instituição de pesquisa. “ABISSAL” é um nome de ficção para uma experiência real.

### Notas de processo

O que custou, o que funcionou e o que eu faria diferente nesta experiência está em [`docs/RETROSPECTIVA.md`](docs/RETROSPECTIVA.md).

---

**Feito à mão.** Sem build, sem bundler, sem `node_modules`. Cada luz que você vê é desenhada em tempo real.
