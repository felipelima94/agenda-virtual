# Criptografia da agenda

## Primeiro acesso

1. Entre com sua conta ChatGPT e crie uma senha da agenda com pelo menos 12 caracteres.
2. Clique em **Gerar chave de recuperação**. Guarde a chave fora da agenda, por exemplo em um gerenciador de senhas.
3. Marque **Guardei a chave de recuperação** e clique em **Ativar criptografia**. Aguarde a sincronização. Se a conexão cair durante a conversão, reabra a agenda e use a mesma senha para continuar.

![Tela de configuração da senha, capturada em ambiente de teste](imagens/criptografia-configuracao.jpg)

## Novo dispositivo e recuperação

Abra a agenda em uma aba do navegador, entre com a mesma conta ChatGPT e digite a senha da agenda. O navegador autorizado volta a abrir a agenda automaticamente, inclusive offline, enquanto a autorização local estiver válida. Para remover a autorização e a chave local, use **Esquecer este dispositivo**.

Se esquecer a senha, clique em **Esqueci a senha**, informe a chave de recuperação e crie uma nova senha. Os outros navegadores precisarão da nova senha quando se conectarem. Um aparelho que permaneça offline pode abrir sua cópia local até a autorização armazenada expirar. Sem a senha, a chave de recuperação ou um aparelho ainda desbloqueado, o conteúdo não pode ser recuperado pela conta ChatGPT.

![Tela de desbloqueio em um segundo cliente de teste](imagens/criptografia-desbloqueio.jpg)

![Tela para recuperar o acesso com a chave guardada](imagens/criptografia-recuperacao.jpg)

## Backup CSV

Abra **Backup CSV** na agenda desbloqueada. Para baixar o arquivo, confirme que ele pode ser lido fora da agenda. Guarde-o em um local protegido. Ao importar, a agenda protege os registros antes de gravar ou sincronizar.

![Tela de backup com confirmação obrigatória antes de exportar](imagens/criptografia-backup.jpg)

## O que é protegido

O navegador criptografa o conteúdo das revisões, inclusive títulos, datas e vínculos, antes de persistir no IndexedDB ou sincronizar com o D1. O serviço mantém metadados operacionais, como o identificador da conta, IDs de revisões e cursores. Um navegador autorizado mantém uma chave local para uso offline. Use **Esquecer este dispositivo** antes de compartilhar um perfil de navegador.

Na atualização, a versão nova converte as revisões existentes e mantém a fila local de cada navegador. Feche outras abas com a versão anterior se a agenda solicitar. Até a conversão concluir, o banco atual ainda pode conter revisões antigas legíveis. Backups históricos do provedor e arquivos CSV já baixados seguem a própria retenção.
