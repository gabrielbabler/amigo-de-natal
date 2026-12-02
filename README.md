# Amigo de Natal

Organizador gratuito de **Amigo Secreto**, **Amigo da Onça** e **Amigo Chocolate** para famílias, amigos e firmas no Brasil — sem cadastro de e-mail/senha, com links para WhatsApp, revelação com IA e sugestões de presentes na Amazon BR e Mercado Livre.

---

## Principais Funcionalidades

- **3 Modos de Jogo** ([`src/lib/types.ts`](src/lib/types.ts)):
  - **Amigo Secreto** (`SECRETO`): Clássico com lista de desejos e dicas.
  - **Amigo da Onça** (`ONCA`): Zoeira liberada, pistas cômicas e prendas secretas.
  - **Amigo Chocolate** (`CHOCOLATE`): Rápido e focado em doces/chocolates.
- **100% Gratuito & Orçamento Livre**:
  - Todas as funcionalidades liberadas sem paywall.
  - O organizador escolhe qualquer valor sugerido (R$ 10 a R$ 5.000) ou marca **"Sem valor definido (livre)"** (`budgetCents = 0`).
- **Privacidade & Acesso Rápido**:
  - Login por WhatsApp + PIN de 4 dígitos (telefones armazenados apenas como HMAC-SHA256 + últimos 4 dígitos; PINs com `scrypt` e bloqueio após 5 tentativas).
- **IA com Cache Semântico (`pgvector`)**:
  - Gera *roast*, 3 pistas e prenda secreta usando Gemini (`gemini-2.5-flash-lite` + fallback `gemini-2.5-flash`).
  - Busca por similaridade semântica no PostgreSQL (`pgvector`) para reutilizar respostas entre grupos diferentes (ex: `"pet-lover"` ↔ `"cachorros"`) **sem repetir o mesmo template dentro do mesmo grupo**.
- **Links de Afiliados Automáticos**:
  - Gera links de busca na Amazon BR e Mercado Livre com base nas tags do sorteado e no orçamento da sala.
- **Observabilidade**:
  - Tracing com **Langfuse** (cache hits, similaridade vetorial, latência e consumo de tokens) + painel interno `/painel-secreto`.

---

## Arquitetura

```mermaid
flowchart TD
    User["Participante / Organizador (Next.js App Router)"] --> API["API Routes (/api/rooms/...)"]
    API --> Draw["Sorteio Derangement (src/lib/draw.ts)"]
    API --> Aff["Links Amazon / Mercado Livre (src/lib/affiliates.ts)"]
    API --> AI["Pipeline IA (src/lib/ai.ts)"]

    AI --> UserCache{"1. Já existe em ai_generations?"}
    UserCache -- Sim --> Render["Substitui {{NOME}} e retorna"]
    UserCache -- Não --> EmbCache{"2. tagsKey em tag_embeddings?"}
    EmbCache -- Sim --> Vec["Vetor em cache (0 chamadas)"]
    EmbCache -- Não --> EmbAPI["Gemini gemini-embedding-001 (768d)"]
    Vec --> PgVec
    EmbAPI --> PgVec

    PgVec["3. Busca HNSW em ai_template_pool<br/>Exclui template_id já usado no group_id"] --> Threshold{"Similaridade >= 0.78?"}
    Threshold -- Sim --> SaveGen["Salva em ai_generations (pool_vector)"] --> Render
    Threshold -- Não --> Gemini["4. Gemini generateContent<br/>(Semáforo max 5 + retry/backoff)"]
    Gemini -- Sucesso --> SaveBoth["Salva em ai_template_pool + ai_generations"] --> Render
    Gemini -- Erro --> Fallback["Retorna fallback-local (não persiste)"]

    AI -.-> LF["Langfuse (traces, similaridade, tokens)"]
```

### Por que essas escolhas?
1. **PostgreSQL + `pgvector` (em vez de um Vector DB externo)**: Reduz infraestrutura e latência mantendo dados relacionais, exclusão por `group_id` e busca vetorial HNSW na mesma transação/instância.
2. **Placeholder `{{NOME}}` + exclusão por `group_id`**: Permite reutilizar respostas entre grupos diferentes sem vazar nomes de outros sorteios e garante que duas pessoas do mesmo grupo com tags idênticas recebam textos diferentes.
3. **Cache de embeddings (`tag_embeddings`)**: Evita chamar a API de embedding para tags sugeridas ou combinações já vistas, zerando chamadas externas em cache hits.
4. **SDK `@google/genai` direto + Langfuse (sem LangChain/LangGraph)**: As gerações são *single-shot* com `responseSchema` JSON nativo do Gemini; LangChain/LangGraph adicionariam abstração desnecessária, enquanto o SDK do Langfuse entrega observabilidade completa de forma leve e *fail-open*.
5. **Nunca persistir `fallback-local`**: Se um pico de tráfego causar `429`, o usuário ainda recebe uma resposta válida na hora, mas o erro temporário não fica preso no cache.
6. **Auto-migração no container (`src/db/migrate.mjs`)**: O `Dockerfile` executa `node migrate.mjs && node server.js` na inicialização, garantindo que novas migrations SQL em `drizzle/` rodem automaticamente a cada deploy no Coolify.

---

## Como Rodar Localmente

### Pré-requisitos
- Node.js 22+
- Docker & Docker Compose (para PostgreSQL 18 com `pgvector`)
- Chave da API do Gemini (`GEMINI_API_KEY`)

### 1. Subir o banco PostgreSQL com `pgvector`
```bash
docker compose up -d
```

### 2. Instalar dependências
```bash
npm install
```

### 3. Configurar variáveis de ambiente
Crie `.env.local` na raiz do projeto:
```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/amigodenatal"
GEMINI_API_KEY="sua-chave-gemini"

# Opcionais (IA & Observabilidade)
GEMINI_MODEL="gemini-2.5-flash-lite"
GEMINI_FALLBACK_MODEL="gemini-2.5-flash"
GEMINI_EMBEDDING_MODEL="gemini-embedding-001"
AI_VECTOR_SIMILARITY_THRESHOLD="0.78"
GEMINI_MAX_CONCURRENCY="5"

# Opcionais (Langfuse)
LANGFUSE_PUBLIC_KEY=""
LANGFUSE_SECRET_KEY=""
LANGFUSE_BASEURL="https://cloud.langfuse.com"

# Segurança / Links
PHONE_HASH_SECRET="um-segredo-aleatorio"
NEXT_PUBLIC_AMAZON_TAG="amigodenatal-20"
```

### 4. Rodar migrations e hot-load inicial (opcional)
```bash
# Aplica as migrations (inclui CREATE EXTENSION vector)
npm run db:migrate

# Pré-popula o pool semântico com as tags sugeridas (resumível e com rate limit)
npm run ai:hotload -- --dry-run
npm run ai:hotload
```

### 5. Iniciar em desenvolvimento e rodar testes
```bash
npm run dev
```
Acesse `http://localhost:3000`.

Para rodar os testes unitários e checagem de tipos:
```bash
npm test
npx tsc --noEmit
```

---

## Deploy (Coolify / Docker)
O `Dockerfile` usa build *standalone* do Next.js e executa `node migrate.mjs && node server.js` no startup do container. Certifique-se de que o banco PostgreSQL em produção utilize uma imagem com `pgvector` (ex: `pgvector/pgvector:pg18`).
