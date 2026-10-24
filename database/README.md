# database

Tudo do banco PostgreSQL:

- `schema.prisma` — o schema (configurado em `package.json` › `prisma.schema`)
- `migrations/` — migrations aplicadas; **nunca edite uma já aplicada**, crie outra
- `seed*.ts` — seeds (`npm run db:seed`, `db:seed-*`)
- `sql/` — SQL operacional e de inventário, com testes ao lado

Regras: mudança de schema gera migration (`prisma migrate dev`), nunca `db push`
contra banco compartilhado; migration destrutiva em etapas; depois de mexer no
schema rode `prisma generate`. No `leadforge_dev` use backup + `migrate deploy`.
