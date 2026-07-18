# nexus-migrate-cli

CLI oficial do bundle **`nexus-pro-cloud-migrator`** (extensão Nexus Pro).
Migra os dados de um banco **Lovable Cloud** (Postgres/Supabase gerenciado) para um
**Supabase próprio**, usando um token temporário gerado pelo wizard.

## Requisitos

- **Node 18+** (usa `fetch` nativo, sem dependências externas)
- **PostgreSQL client tools 15+** com `pg_dump` e `psql` no `PATH`

Verifique com:

```bash
pg_dump --version
psql --version
```

## Uso

```bash
npx github:<user>/nexus-migrate-cli <token>
```

O `<token>` é gerado pelo wizard do Nexus Pro (base64 de um JSON com a URL do helper,
uma access key temporária e os dados do destino). A CLI:

1. Consulta o helper para obter a `DATABASE_URL` de origem.
2. Roda `pg_dump` (schema `public`, apenas dados, `--column-inserts`).
3. Aplica o dump no banco de destino via `psql`.
4. Revoga a access key ao final.

Todo o progresso é impresso com o prefixo `[nexus-migrate]`.

## Segurança

- O **token expira quando o wizard é fechado** e a access key é **revogada** ao final da execução.
- **Nunca** commite o token nem o compartilhe — ele concede acesso temporário aos seus bancos.
- Este repositório **não contém segredos**: todas as credenciais são passadas em runtime.
- O dump temporário é gravado no diretório temporário do SO e **removido** ao final.

## Extensão Nexus Pro

Esta CLI é executada pelo wizard do bundle `nexus-pro-cloud-migrator`.
Para gerar o token e acompanhar a migração, use a extensão Nexus Pro.

## Licença

[MIT](./LICENSE) — Nexus Pro, 2026.
