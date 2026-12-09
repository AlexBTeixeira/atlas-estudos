# Comece aqui: montando a sua versão do Atlas

Este repositório é o Atlas do Alex, um app pessoal com dois apps dentro: **Estudos** (aulas, IA, Notion, revisão espaçada) e **Lugares** (restaurantes/cafés, mapa, fotos). Ele roda de graça na Cloudflare (Worker + banco D1 + armazenamento R2).

O código não traz nenhuma chave nem senha. Mas o **banco, as chaves de IA, o Notion e a hospedagem são dele**, então você precisa criar os seus. Esta página lista o que verificar e configurar. Dá para entregar tudo ao Claude: no fim tem um prompt pronto.

---

## 0. Antes de tudo

- **Trabalhe numa cópia sua.** Faça um *fork* no GitHub (ou clone e suba para um repositório seu). Não faça push no repositório do Alex.
- **Instale** o Node.js 20 ou mais novo e o Git.
- **Crie uma conta na Cloudflare** (o plano gratuito basta) e conecte o terminal a ela: `npx wrangler login`.
- **O `CLAUDE.md` descreve a infraestrutura do Alex** (a máquina virtual dele, ids de agente, os portais FIA/PUCRS). O Claude segue esse arquivo, então peça para ele atualizar o `CLAUDE.md` à medida que você adaptar o projeto. Se não, ele vai continuar seguindo instruções que valem para o Alex.

---

## 1. Cloudflare: banco e armazenamento

Em `worker/wrangler.toml`:

| O que | O que fazer |
|---|---|
| `database_id` | **Trocar.** O valor atual é o banco do Alex (e você não tem acesso a ele). Crie o seu com `npx wrangler d1 create atlas-estudos --config worker/wrangler.toml` e cole o id que aparecer. |
| `bucket_name = "atlas-fotos"` (aparece duas vezes) | Crie o seu bucket com `npx wrangler r2 bucket create atlas-fotos`. O nome pode ficar igual, porque cada conta tem os seus próprios buckets. Talvez a Cloudflare peça para ativar o R2 no painel (continua gratuito até 10 GB). Sem R2, o app funciona, mas fotos e arquivos ficam só no aparelho. |
| `PORTAL_AGENTS = "agent-..."` | **Apagar o valor** (deixe `""`). É o id da máquina do Alex que lê o portal da faculdade dele (veja a seção 5). |
| `APP_ORIGIN` | Depois do primeiro deploy, coloque aqui o endereço do seu app (ex.: `https://atlas-estudos.SEU-USUARIO.workers.dev`). Isso trava quem pode chamar a API. |
| `name = "atlas-estudos"` | Pode manter. Ele vira parte do endereço `*.workers.dev` da sua conta. |
| `AI_PROVIDER` | `"gemini"` ou `"claude"`: escolha o provedor para o qual você tiver chave (seção 2). |

Crie as tabelas:

```bash
npm install
npm run db:init          # banco local (para testar no PC)
npm run db:init:remote   # banco de produção
```

Num banco novo, o `db:init` já cria tudo. **Não rode** os comandos `db:migrate*`: eles servem para atualizar o banco antigo do Alex.

---

## 2. Chaves de IA (basta uma)

A IA enriquece as notas, cria tags e títulos e gera questões e flashcards. As chaves ficam **só no servidor** (Worker Secrets) e nunca entram no app nem no repositório.

- **Gemini (Google)**: tem um plano gratuito. Pegue a chave em <https://aistudio.google.com/apikey> e salve com `npx wrangler secret put GEMINI_API_KEY --config worker/wrangler.toml`.
- **Claude (Anthropic)**: é pago por uso, mas o modelo padrão (`claude-haiku-4-5`) é barato. Pegue a chave em <https://console.anthropic.com> (precisa cadastrar créditos) e salve com `npx wrangler secret put ANTHROPIC_API_KEY --config worker/wrangler.toml`.

No app, o provedor é escolhido em **Estudos → Mais → Configurações → Provedor de IA**. Se escolher um provedor sem chave configurada, a IA dá erro.

---

## 3. Notion (opcional)

Serve para exportar as notas enriquecidas para o seu Notion.

1. Acesse <https://www.notion.so/profile/integrations>, crie uma integração **interna** e copie o token (começa com `ntn_`).
2. Salve o token com `npx wrangler secret put NOTION_API_KEY --config worker/wrangler.toml`.
3. **Esta etapa é a que mais falha:** no Notion, abra a página (ou banco de dados) onde as notas devem cair e use **⋯ → Conexões → adicionar a sua integração**. Sem isso, a API não enxerga a página.
4. No app, abra **Configurações → Destino padrão do Notion (por curso)** e cole o link ou o id dessa página para cada curso.

---

## 4. Token de acesso ao app (obrigatório se for publicar)

Sem ele, **qualquer pessoa que descobrir o endereço do app consegue ler e gravar no seu banco e gastar a sua cota de IA**.

1. Gere uma senha longa e aleatória, por exemplo com `node -e "console.log(crypto.randomUUID()+crypto.randomUUID())"`.
2. Salve com `npx wrangler secret put APP_ACCESS_TOKEN --config worker/wrangler.toml`.
3. Em cada aparelho, abra o app e cole o mesmo token em **Configurações do Atlas** (ícone de engrenagem no hub) → **Token de acesso**.

Nada mais é necessário: `RUNNER_TOKEN` só serve para o agente do portal do Alex.

---

## 5. Coisas do Alex que você pode ignorar ou remover

Estas partes dependem de coisas que **não estão neste repositório** e não vão funcionar para você sem trabalho extra:

- **Portal das faculdades (FIA / PUCRS) e a tela "Agente"**: um robô em Python (outro projeto do Alex, rodando numa máquina virtual dele) lê o portal das pós-graduações dele e registra o tempo das aulas. Ignore **Configurações → Portal** e a tela Agente, ou peça ao Claude para esconder ou remover isso.
- **`npm run vault:import`** (`scripts/vault-import.mjs`) importa as anotações do Alex de uma pasta que só existe no computador dele.
- **`scripts/migrate-notes.mjs`** migra dados de uma versão antiga do app dele. Você não precisa.
- **A cidade padrão do Lugares** é Porto Alegre: `DEFAULT_CITY_HINT` em `worker/src/places.ts`. Troque pela sua cidade, porque ela é usada para achar no mapa os endereços que não informam a cidade.
- **Se não quiser o app Lugares**, ele pode ficar lá sem atrapalhar (só é baixado quando você o abre), ou o Claude pode tirá-lo do hub (`src/hub/apps.js`).

---

## 6. Google Maps (opcional, só no Lugares)

Serve só para o botão "buscar no Google", que preenche nome, endereço e fotos de um lugar. **O mapa em si não precisa da chave** (ele usa OpenStreetMap, que é gratuito).

1. No Google Cloud Console, crie um projeto e **ative a "Places API (New)"**. É preciso cadastrar um cartão (tem uma cota mensal gratuita).
2. Crie uma chave e **restrinja** o uso dela à Places API (New).
3. Salve com `npx wrangler secret put GOOGLE_MAPS_API_KEY --config worker/wrangler.toml`.

---

## 7. Rodar no computador (para testar)

1. Copie `worker/.dev.vars.example` para `worker/.dev.vars` e preencha as chaves que tiver (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `NOTION_API_KEY`, `GOOGLE_MAPS_API_KEY`). Esse arquivo nunca vai para o Git.
2. Abra dois terminais: no primeiro rode `npm run worker:dev` (servidor em `:8787`), no segundo `npm run dev`.
3. Abra <http://localhost:5173>.

Mesmo sem o servidor, o app abre e guarda tudo localmente. Só a IA, o Notion e a sincronização precisam dele.

---

## 8. Publicar

```bash
npm run build
npm run worker:deploy
```

O comando mostra o endereço `https://atlas-estudos.<sua-conta>.workers.dev`. Em seguida:

1. Coloque esse endereço em `APP_ORIGIN` (seção 1) e rode `npm run worker:deploy` de novo.
2. Abra o endereço no celular e use **"Adicionar à tela inicial"**: o app funciona como aplicativo e também offline.
3. Cole o token de acesso (seção 4) em cada aparelho.

---

## Checklist

- [ ] Fork / repositório meu
- [ ] `wrangler login` feito
- [ ] `database_id` trocado pelo meu banco D1
- [ ] Bucket R2 criado
- [ ] `PORTAL_AGENTS` esvaziado
- [ ] `db:init` e `db:init:remote` rodados
- [ ] Pelo menos uma chave de IA (`GEMINI_API_KEY` ou `ANTHROPIC_API_KEY`) e o `AI_PROVIDER` correspondente
- [ ] `APP_ACCESS_TOKEN` criado e colado no app
- [ ] (opcional) Notion: token + página compartilhada com a integração + destino por curso
- [ ] (opcional) `GOOGLE_MAPS_API_KEY`
- [ ] `DEFAULT_CITY_HINT` com a minha cidade
- [ ] Deploy feito e `APP_ORIGIN` preenchido
- [ ] `CLAUDE.md` atualizado para a minha versão

---

## Prompt para mandar ao Claude

> Clonei este repositório para fazer a minha própria versão. Leia o `COMECE-AQUI.md` e o `CLAUDE.md` e me guie pela configuração, um passo de cada vez: troque o `database_id` pelo meu banco D1, esvazie `PORTAL_AGENTS`, ajuste `DEFAULT_CITY_HINT` para [minha cidade] e rode os comandos de criação do banco. Quando chegar nas chaves de API, me diga o comando e eu mesma colo a chave (não quero colá-la no chat). Eu [quero / não quero] a parte de portal da faculdade e a tela Agente, e [quero / não quero] o app Lugares. No fim, atualize o `CLAUDE.md` para descrever a MINHA instalação, sem a VM e os portais do Alex.
