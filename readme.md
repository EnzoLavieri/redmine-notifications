# Notificador do Redmine

Extensão do Chrome que avisa quando há movimentação nas tarefas de um projeto do Redmine: tarefa nova, comentário, mudança de status, de responsável ou de outros campos.

Ela só lê dados. Nada no Redmine é alterado.

## Instalar

1. Faça o clone desse repositório.
2. No Chrome, abra `chrome://extensions`.
3. Ligue o **Modo do desenvolvedor**, no canto superior direito.
4. Clique em **Carregar sem compactação** e escolha corretamente o caminho absoluto de onde voce fez o clone.
5. A extenção vai abrir automaticamente.

Para ver o contador sempre, clique no ícone de quebra-cabeça do Chrome e fixe a extensão.

Não apague nem mova a pasta depois: o Chrome lê a extensão direto dela.

## Configurar

1. Informe o endereço do Redmine. Pode colar a URL de qualquer página do projeto.
2. Informe a chave de API. No Redmine, ela fica em **Minha conta**, na lateral, em **Chave de acesso à API > Exibir**.
3. Clique em **Conectar** e aceite o pedido de permissão do Chrome. Ele vale só para o endereço informado.
4. Escolha o projeto, marque o que quer receber e clique em **Salvar**.
5. Clique em **Testar aviso** para conferir se o Windows está mostrando as notificações.

Os avisos valem a partir desse momento. O que aconteceu antes não aparece.

## Se algo não funcionar

| O que aparece | O que fazer |
| --- | --- |
| Acesso negado | Peça a um administrador para ativar a API em **Administração > Configurações > API > Habilitar a API REST**. |
| Chave de API recusada | Copie a chave de novo em **Minha conta**. |
| O servidor redirecionou | Troque `http` por `https` no endereço, ou o contrário. |
| Não consegui falar com o Redmine | Confira a internet e a VPN. |
| O teste não mostra aviso | No Windows, desligue o "Não incomodar" e ative as notificações do Google Chrome em **Configurações > Sistema > Notificações**. |

## Bom saber

- Com o Chrome fechado não há avisos. Ao abrir de novo, a extensão busca o que aconteceu nesse período.
- **Uma tarefa for atribuída a mim** gera um aviso com o título "Atribuída a você", tanto em tarefa nova quanto em troca de responsável. Atribuição a um grupo do qual você faz parte não conta.
- Mais de 5 movimentações de uma vez viram um único aviso, menos as atribuídas a você, que continuam separadas (até 5). A lista completa fica no ícone (últimas 100).
- A chave de API fica guardada só neste perfil do Chrome, sem criptografia própria. Ela dá o mesmo acesso que o seu usuário tem no Redmine; não a compartilhe.
- **Desconectar**, na parte de Conexão das configurações, apaga a chave e todos os dados da extensão.
- Depois de editar o código, clique em recarregar no cartão da extensão em `chrome://extensions`.

## Como contribuir

Achou um problema ou tem uma ideia? Abra uma [issue](https://github.com/EnzoLavieri/redmine-notifications/issues) contando o que aconteceu ou o que você gostaria de ver. Em caso de erro, informe a versão do Redmine e a mensagem que apareceu. Nunca publique sua chave de API nem dados das suas tarefas.

Para enviar uma mudança no código:

1. Faça um fork do repositório e clone o seu fork.
2. Crie uma branch a partir da `main`, por exemplo `git switch -c feat/nome-da-mudanca`.
3. Carregue a pasta no Chrome, como em [Instalar](#instalar). Não há nada para compilar nem dependências para instalar.
4. Faça a mudança e recarregue a extensão em `chrome://extensions`.
5. Teste com um projeto do Redmine: conecte, salve, altere uma tarefa e confira se o aviso chega. Desmarque **Ignorar o que eu mesmo fizer** para receber avisos das suas próprias alterações.
6. Faça o commit com um prefixo que diga o tipo da mudança: `feat:` para novidade, `fix:` para correção, `docs:` para documentação.
7. Abra um pull request para a `main` explicando o que mudou e como você testou. Se mexeu nas telas, inclua uma captura.

### Onde fica cada coisa

| Arquivo | O que faz |
| --- | --- |
| `background.js` | Agenda as checagens, mostra os avisos e grava as configurações. |
| `lib/redmine.js` | Conversa com a API do Redmine. |
| `lib/poll.js` | Descobre o que mudou desde a última checagem e aplica as preferências. |
| `lib/describe.js` | Transforma o histórico do Redmine no texto do aviso. |
| `options.*` | Página de configurações. |
| `popup.*` | Lista que abre ao clicar no ícone. |
| `ui.css` | Cores e botões usados nas duas telas. |

### O que manter

- A extensão só lê dados: nenhuma chamada pode criar, alterar ou apagar algo no Redmine.
- A chave de API vai apenas no cabeçalho da requisição, nunca na URL, em logs ou para outro servidor.
- Textos vindos do Redmine entram na tela com `textContent`, nunca com `innerHTML`.
- Novas permissões no `manifest.json` precisam ser justificadas no pull request.
- Os textos da interface são em português.
