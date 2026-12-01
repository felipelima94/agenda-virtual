# Agenda Virtual

Agenda em português para registrar atividades e planejar eventos no PC e no Android. A versão hospedada exige a conta ChatGPT autorizada. [Abrir Agenda Virtual](https://agenda-virtual-felipe.tangrackle3.chatgpt.site)

## Criptografia e recuperação

A agenda pede uma senha própria depois do login com o ChatGPT. O [guia de criptografia](docs/criptografia.md) mostra a configuração, o desbloqueio em um aparelho novo, a recuperação e a exportação de backup.

## Backup CSV

1. Abra **Backup CSV**. Para incluir as mudanças de outros aparelhos, aguarde a indicação **Sincronizado**.
2. Confirme que o CSV pode ser lido fora da agenda e use **Exportar CSV** para baixar o histórico disponível no aparelho, incluindo anotações, eventos, conflitos, exclusões e alterações ainda pendentes.
3. Para restaurar, selecione o arquivo em **Arquivo de backup** e clique em **Importar CSV**. A importação valida o arquivo inteiro, preserva as mudanças que já estão na agenda e ignora versões idênticas. O histórico importado fica disponível no aparelho e entra na fila de sincronização da conta aberta.

O backup usa UTF-8, vírgulas como separador e uma linha por versão do registro. Guarde o CSV exportado sem alterações para preservar identificadores e referências entre versões. O arquivo contém o texto das anotações e dos eventos.

## Desenvolvimento local

Use Node.js 24 ou superior. O projeto usa somente módulos nativos do Node.js e APIs do navegador.

```sh
node --test
node scripts/build.mjs
node scripts/dev.mjs
```

Abra `http://localhost:4173`. O servidor local simula uma conta e usa SQLite em memória. Para manter os dados entre reinícios, rode `AGENDA_DEV_DB=agenda-dev.sqlite node scripts/dev.mjs`. Use `PORT` para trocar a porta.

## Deploy no ChatGPT Sites

### Preparar

- Use uma conta com acesso de proprietário ao Site e o plugin Sites no Codex. Preserve o `project_id` e o vínculo `d1` em `.openai/hosting.json` para publicar no mesmo endereço com o mesmo banco.
- Rode `node --test` e `node scripts/build.mjs`. O build gera o Worker em `dist/server/index.js` com os arquivos da PWA embutidos.
- Para mudanças no banco, acrescente uma migração SQL em `drizzle/` e sua entrada no fim de `drizzle/meta/_journal.json`. O Sites aplica as migrações do pacote antes de subir o Worker. Mantenha imutáveis as migrações já aplicadas.

### Empacotar e publicar uma atualização

1. No plugin Sites, obtenha o Site com `get_site` e solicite a credencial de escrita de seu repositório com `create_source_repository_write_credential`. Use o `project_id` do manifesto em ambas as operações.
2. A partir de um checkout do repositório do Sites, rode o helper abaixo. Para obter o checkout, inicie o mesmo comando em um diretório vazio e envie apenas `credential` pelo stdin. O resultado dessa abertura informa o `checkout_path` onde a atualização deve ser aplicada.

   ```sh
   node /caminho/do/plugin/sites/scripts/site-workflow.mjs --project-id ID_DO_MANIFESTO
   ```

3. Quando o helper estiver pronto, envie um objeto JSON em uma única linha pelo stdin. Substitua `CREDENCIAL` e `RESULTADO_DA_ABERTURA` pelos objetos retornados pelo plugin e pelo helper, respectivamente. Use um caminho absoluto para o pacote, fora do checkout. Mantenha a credencial fora de arquivos, logs e argumentos de terminal.

   ```text
   {"credential":CREDENCIAL,"source":RESULTADO_DA_ABERTURA,"commands":[["node","--test"],["node","scripts/build.mjs"]],"archivePath":"/tmp/agenda-virtual-site.tar.gz"}
   ```

4. O helper faz commit e push para o repositório do Sites e gera o pacote. Passe `project_id`, `commit_sha` e `archive` retornados para `save_version_and_deploy_private`, mantendo o acesso restrito ao proprietário.
5. Aguarde o status `succeeded` do deploy e abra a URL publicada. Confirme que a agenda sincroniza e que exportar e reimportar o mesmo CSV mantém o número de registros. Se o deploy falhar, consulte o status e os logs do Worker do Site. Para retomar após uma falha com versão já salva, use o `version_id` retornado com `deploy_private_site_version`.


### Verificar uma publicação com criptografia

- Publique o Worker e a migração aditiva `0001_vault` no mesmo pacote. O D1 registra a configuração por conta, os dispositivos e o estado de proteção de cada revisão. A conversão do conteúdo ocorre no primeiro desbloqueio da conta.
- Em ambiente de teste, use um banco local legado com registros fictícios, interrompa a conversão, reabra e confirme o mesmo histórico. Teste um segundo perfil de navegador e confira que a senha é solicitada. Verifique que o ambiente retoma a sincronização após uma alteração offline.
- Nos diagnósticos, inspecione contagens e indicadores de migração. Evite registrar corpos das requisições e respostas. Para corrigir uma falha após a ativação, publique uma versão compatível com o formato criptografado. Uma versão anterior à criptografia não consegue ler as revisões convertidas.
