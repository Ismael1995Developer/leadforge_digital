# 🚀 Guia de Deploy - WordPress CMS

> **Guia legado do WordPress CMS, não do LeadForge.** O WordPress CMS foi
> **desativado** na reorganização da VPS de 23/11/2026: os arquivos estão em
> `/srv/deletar/wordpress` (pasta real antiga:
> `/opt/projects/static-sites/personal-portfolio/wordpress`; este guia citava
> `/opt/projects/wordpress-cms`). Os serviços estão parados; não os recrie.
> Os caminhos abaixo foram atualizados só para não apontar para pastas que
> já não existem.
>
> O deploy do LeadForge (imagens, Watchtower, healthcheck, rollback) está em
> [`docs/padroes-infraestrutura.md`](padroes-infraestrutura.md) e no
> `.github/workflows/main.yml`.

## Layout atual da VPS (23/11/2026)

Sem symlink; os caminhos antigos não existem mais. Os projetos Compose têm
`name:` fixo — rode `docker compose` a partir da pasta nova.

- LeadForge (site, API, Postgres, wpp-gateway, worker, umami): `/srv/sistemas/leadforge` (antes `/opt/projects/static-sites/personal-portfolio/frontcode`)
- n8n: `/srv/sistemas/leadforge/n8n` (antes `/opt/projects/infra/n8n`)
- Backups: `/srv/backups` (manuais em `/srv/backups/manual/<app>/`, antigos em `/srv/backups/antigos/`). `/home/deployer/backups` e `/opt/backups` não são mais usados.
- WordPress CMS (desativado): `/srv/deletar/wordpress`
- Nginx Proxy Manager permanece em `/opt/npm`; Watchtower global permanece em `/opt/projects/watchtower`.

Guia rápido (histórico) para o WordPress CMS no servidor — não usar para subir o serviço de novo.

## 📋 Pré-requisitos

- ✅ Docker e Docker Compose instalados
- ✅ Nginx Proxy Manager rodando
- ✅ Rede `npm_default` criada
- ✅ Acesso SSH ao servidor

## 🔧 Passo a Passo

### 1. Conectar ao Servidor

```bash
ssh usuario@seu-servidor.com
```

### 2. Criar Estrutura de Pastas

```bash
sudo mkdir -p /srv/deletar/wordpress
cd /srv/deletar/wordpress
```

### 3. Transferir Arquivos

No seu computador local:

```bash
# Via SCP
scp -r wordpress-cms/* usuario@seu-servidor.com:/srv/deletar/wordpress/

# Ou via Git (recomendado)
# Primeiro, commite os arquivos do wordpress-cms
git add wordpress-cms/
git commit -m "Add WordPress CMS Docker setup"
git push

# No servidor
cd /srv/deletar
# (histórico) o WordPress já está em /srv/deletar/wordpress; não clonar de novo
```

### 4. Configurar Variáveis de Ambiente

```bash
# Copiar exemplo
cp env.example .env

# Editar com senhas fortes
nano .env
```

**IMPORTANTE**: Altere as senhas padrão!

```env
WORDPRESS_DB_NAME=wp_db
WORDPRESS_DB_USER=wp_user
WORDPRESS_DB_PASSWORD=SENHA_FORTE_AQUI
MYSQL_ROOT_PASSWORD=SENHA_ROOT_FORTE_AQUI
```

### 5. Verificar/Criar Rede Docker

```bash
# Verificar se a rede existe
docker network ls | grep npm_default

# Se não existir, criar
docker network create npm_default
```

### 6. Iniciar Containers

```bash
# Iniciar em background
docker-compose up -d

# Verificar status
docker-compose ps

# Ver logs
docker-compose logs -f
```

### 7. Configurar no Nginx Proxy Manager

1. Acesse o NPM (geralmente na porta 81)
2. Vá em **Proxy Hosts** → **Add Proxy Host**
3. Configure:

   **Details:**
   - Domain Names: `cms.ismaelcode.dev.br`
   - Scheme: `http`
   - Forward Hostname/IP: `wordpress_cms` (nome do container)
   - Forward Port: `80`
   - Cache Assets: ⬜ (opcional)
   - Block Common Exploits: ✅
   - Websockets Support: ⬜ (se não usar)

   **SSL:**
   - SSL Certificate: Request a new SSL Certificate
   - Force SSL: ✅
   - HTTP/2 Support: ✅
   - HSTS Enabled: ✅

4. Salvar

### 8. Verificar Funcionamento

```bash
# Verificar se WordPress responde
curl -I http://localhost:80

# Verificar logs
docker-compose logs wordpress_cms

# Verificar se está na rede correta
docker network inspect npm_default | grep wordpress
```

### 9. Acessar WordPress

1. Acesse: `https://cms.ismaelcode.dev.br`
2. Complete a instalação inicial do WordPress
3. Configure usuário admin e senha

## ✅ Checklist Pós-Deploy

- [ ] Containers rodando: `docker-compose ps`
- [ ] Logs sem erros: `docker-compose logs`
- [ ] WordPress acessível via HTTPS
- [ ] SSL funcionando corretamente
- [ ] Instalação inicial do WordPress concluída
- [ ] Backup inicial configurado

## 🔄 Comandos Úteis

```bash
# Parar containers
docker-compose down

# Reiniciar containers
docker-compose restart

# Ver logs em tempo real
docker-compose logs -f wordpress_cms

# Acessar container WordPress
docker exec -it wordpress_cms bash

# Backup do banco
docker exec wordpress_db mysqldump -u wp_user -pwp_pass wp_db > backup.sql

# Limpar tudo (CUIDADO!)
docker-compose down -v
```

## 🐛 Troubleshooting

### Containers não iniciam

```bash
# Ver logs completos
docker-compose logs

# Verificar status
docker-compose ps -a

# Remover e recriar
docker-compose down
docker-compose up -d
```

### Erro de conexão com banco

```bash
# Verificar se o banco está rodando
docker-compose ps wordpress_db

# Verificar logs do banco
docker-compose logs wordpress_db

# Testar conexão
docker exec wordpress_db mysql -u wp_user -pwp_pass wp_db
```

### WordPress não carrega

1. Verificar proxy no NPM
2. Verificar se container está na rede: `docker network inspect npm_default`
3. Testar conexão direta: `docker exec wordpress_cms curl -I http://localhost:80`
4. Verificar DNS: `dig cms.ismaelcode.dev.br`

## 📦 Backup Automático (Opcional)

Crie um script de backup em `/srv/deletar/wordpress/backup.sh`:

```bash
#!/bin/bash
BACKUP_DIR="/srv/backups/antigos/wordpress-$(date +%Y%m%d)"
mkdir -p $BACKUP_DIR

# Backup do banco
docker exec wordpress_db mysqldump -u wp_user -pwp_pass wp_db > $BACKUP_DIR/database.sql

# Backup dos arquivos
docker run --rm -v wordpress-cms_wp_data:/data -v $BACKUP_DIR:/backup alpine tar czf /backup/wordpress-files.tar.gz -C /data .

echo "Backup concluído em $BACKUP_DIR"
```

Adicione ao crontab para executar diariamente:

```bash
0 2 * * * /srv/deletar/wordpress/backup.sh
```
