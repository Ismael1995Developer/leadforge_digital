# WordPress CMS - Docker Setup

Configuração Docker para WordPress CMS seguindo o padrão da infraestrutura.

## 📋 Pré-requisitos

- Docker e Docker Compose instalados
- Nginx Proxy Manager configurado
- Rede `npm_default` criada externamente

## 🚀 Instalação

### 1. Criar arquivo .env

```bash
cp env.example .env
```

Edite o arquivo `.env` e configure as senhas conforme necessário.

### 2. Iniciar os containers

```bash
docker-compose up -d
```

### 3. Configurar no Nginx Proxy Manager

- **Domain Names**: `cms.ismaelcode.dev.br`
- **Forward Hostname/IP**: `wordpress_cms`
- **Forward Port**: `80`
- **SSL**: Habilitar SSL Let's Encrypt

## 📁 Estrutura

```
wordpress-cms/
├── docker-compose.yml    # Configuração dos containers
├── .env                  # Variáveis de ambiente (não commitado)
├── env.example           # Exemplo de variáveis
├── DEPLOY.md             # Guia de deploy
└── README.md             # Este arquivo
```

## 🔧 Configuração

### Containers

- **wordpress_cms**: Container WordPress (PHP 8.2 + Apache)
- **wordpress_db**: Container MariaDB 10.6 (banco de dados)

### Volumes

- `wp_data`: Dados do WordPress (plugins, themes, uploads)
- `db_data`: Dados do banco de dados MySQL

### Rede

- `npm_default`: Rede externa compartilhada com Nginx Proxy Manager

## 🔐 Segurança

⚠️ **IMPORTANTE**: 

1. Altere as senhas padrão no arquivo `.env`
2. Não commite o arquivo `.env` no Git
3. Use senhas fortes para produção

## 📝 Comandos Úteis

```bash
# Iniciar containers
docker-compose up -d

# Parar containers
docker-compose down

# Ver logs
docker-compose logs -f

# Ver logs do WordPress
docker-compose logs -f wordpress_cms

# Ver logs do banco
docker-compose logs -f wordpress_db

# Acessar container WordPress
docker exec -it wordpress_cms bash

# Backup do banco de dados
docker exec wordpress_db mysqldump -u wp_user -pwp_pass wp_db > backup.sql

# Restaurar banco de dados
docker exec -i wordpress_db mysql -u wp_user -pwp_pass wp_db < backup.sql
```

## 🌐 Acesso

Após configurar no Nginx Proxy Manager:

- **URL**: https://cms.ismaelcode.dev.br
- **WP Admin**: https://cms.ismaelcode.dev.br/wp-admin

## 🔄 Atualização

Para atualizar o WordPress:

```bash
# Parar containers
docker-compose down

# Atualizar imagem
docker-compose pull

# Reiniciar
docker-compose up -d
```

## 📦 Backup

### Backup completo (WordPress + Database)

```bash
# Criar diretório de backup
mkdir -p ../backups/wordpress-$(date +%Y%m%d)

# Backup do banco
docker exec wordpress_db mysqldump -u wp_user -pwp_pass wp_db > ../backups/wordpress-$(date +%Y%m%d)/database.sql

# Backup dos arquivos WordPress
docker run --rm -v wordpress-cms_wp_data:/data -v $(pwd)/../backups/wordpress-$(date +%Y%m%d):/backup alpine tar czf /backup/wordpress-files.tar.gz -C /data .
```

## 🐛 Troubleshooting

### Container não inicia

```bash
# Verificar logs
docker-compose logs

# Verificar status
docker-compose ps

# Verificar rede
docker network inspect npm_default
```

### Erro de conexão com banco

- Verifique se o container `wordpress_db` está rodando
- Verifique as credenciais no `.env`
- Verifique se ambos estão na mesma rede `npm_default`

### WordPress não carrega

- Verifique no Nginx Proxy Manager se o proxy está configurado corretamente
- Verifique se o container está expondo a porta 80
- Verifique os logs: `docker-compose logs wordpress_cms`

