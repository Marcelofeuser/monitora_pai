#!/usr/bin/env bash
# Notificações (Expo Push) + botão Sair com confirmação — Ampara 1.0.1
# Uso: bash ~/Projects/insightdisc/artifacts/controle-parental/scripts/notificacoes-1.0.1.sh
set -euo pipefail
ROOT=~/Projects/insightdisc
APP=$ROOT/artifacts/controle-parental
cd "$ROOT"

echo "==> 1/5 Migration 0008 (tabela expo_push_tokens) no Postgres de PRODUÇÃO"
railway ssh --service postgres --environment production -- sh -c "echo LS0gTm90aWZpY2HDp8O1ZXMgbmF0aXZhcyAoRXhwbyBQdXNoKSBkb3MgYXBwcyBBbXBhcmEgKHJlc3BvbnPDoXZlbCkgZSBBbXBhcmEgS2lkcy4KLS0gU8OzIGFkaWNpb25hIHVtYSB0YWJlbGEgbm92YS4gTsOjbyBhbHRlcmEgbmVtIGFwYWdhIGRhZG9zIGV4aXN0ZW50ZXMuCkJFR0lOOwpTRVQgTE9DQUwgbG9ja190aW1lb3V0ID0gJzVzJzsKU0VUIExPQ0FMIHN0YXRlbWVudF90aW1lb3V0ID0gJzYwcyc7CgpDUkVBVEUgVEFCTEUgSUYgTk9UIEVYSVNUUyBleHBvX3B1c2hfdG9rZW5zICgKICBpZCB1dWlkIFBSSU1BUlkgS0VZIERFRkFVTFQgZ2VuX3JhbmRvbV91dWlkKCksCiAgdG9rZW4gdGV4dCBOT1QgTlVMTCBVTklRVUUsCiAgcGFyZW50X3VzZXJfaWQgdGV4dCBSRUZFUkVOQ0VTIHVzZXJzKGlkKSBPTiBERUxFVEUgQ0FTQ0FERSwKICBjaGlsZF9pZCB0ZXh0IFJFRkVSRU5DRVMgdXNlcnMoaWQpIE9OIERFTEVURSBDQVNDQURFLAogIHBsYXRmb3JtIHRleHQsCiAgY3JlYXRlZF9hdCB0aW1lc3RhbXAgTk9UIE5VTEwgREVGQVVMVCBub3coKSwKICB1cGRhdGVkX2F0IHRpbWVzdGFtcCBOT1QgTlVMTCBERUZBVUxUIG5vdygpLAogIENPTlNUUkFJTlQgZXhwb19wdXNoX3Rva2Vuc19vbmVfb3duZXIgQ0hFQ0sgKAogICAgKHBhcmVudF91c2VyX2lkIElTIE5PVCBOVUxMIEFORCBjaGlsZF9pZCBJUyBOVUxMKQogICAgT1IgKHBhcmVudF91c2VyX2lkIElTIE5VTEwgQU5EIGNoaWxkX2lkIElTIE5PVCBOVUxMKQogICkKKTsKCkNSRUFURSBJTkRFWCBJRiBOT1QgRVhJU1RTIGV4cG9fcHVzaF90b2tlbnNfcGFyZW50X2lkeCBPTiBleHBvX3B1c2hfdG9rZW5zIChwYXJlbnRfdXNlcl9pZCk7CkNSRUFURSBJTkRFWCBJRiBOT1QgRVhJU1RTIGV4cG9fcHVzaF90b2tlbnNfY2hpbGRfaWR4IE9OIGV4cG9fcHVzaF90b2tlbnMgKGNoaWxkX2lkKTsKCkNPTU1JVDsK | base64 -d | psql -v ON_ERROR_STOP=1 -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\""
railway ssh --service postgres --environment production -- sh -c "psql -tA -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"select count(*) from information_schema.tables where table_name='expo_push_tokens'\"" | grep -q 1 \
  || { echo "ERRO: tabela expo_push_tokens não apareceu. Nada foi publicado."; exit 1; }
echo "    ok: tabela criada"

echo "==> 2/5 Instalando expo-notifications no app nativo"
cd "$APP"
npx expo install expo-notifications

echo "==> 3/5 Typecheck (api-server e app nativo)"
cd "$ROOT"
node_modules/.bin/tsc -p lib/db/tsconfig.json
( cd artifacts/api-server && ../../node_modules/.bin/tsc -p tsconfig.json --noEmit )
( cd "$APP" && node_modules/.bin/tsc --noEmit -p . )
echo "    ok: sem erros"

echo "==> 4/5 Commit e push (publica o servidor no Railway)"
git add lib/db/migrations/0008_expo_push_tokens.sql lib/db/src/schema/notifications.ts \
  artifacts/api-server/src/lib/expoPush.ts artifacts/api-server/src/lib/notify.ts \
  artifacts/api-server/src/routes/conversations.ts artifacts/api-server/src/routes/groups.ts artifacts/api-server/src/routes/notifications.ts \
  artifacts/controle-parental/native/pushNotifications.ts artifacts/controle-parental/native/api.ts \
  artifacts/controle-parental/native/ParentApp.tsx artifacts/controle-parental/native/ChildApp.tsx \
  artifacts/controle-parental/app.config.js artifacts/controle-parental/package.json artifacts/controle-parental/app.json artifacts/controle-parental/eas.json \
  artifacts/controle-parental/scripts/notificacoes-1.0.1.sh
git add pnpm-lock.yaml 2>/dev/null || true
git commit -m "notificacoes: Expo Push a cada mensagem (nome + texto) e Sair da crianca com confirmacao"
git push origin main

echo "==> 5/5 Pods dos dois apps iOS"
( cd "$APP/ios-responsavel" && pod install )
( cd "$APP/ios" && pod install )
echo
echo "PRONTO. Falta: IDs do EAS, chave APNs no Expo, capability Push no Xcode e build 1.0.1 (ver chat)."
