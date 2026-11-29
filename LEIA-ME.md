# Sistema Papaleguas — expedição, cozinha e motoboys

Quatro telas que conversam em tempo real pelo Supabase:

| Tela | Onde abre | Para quê |
|---|---|---|
| `expedicao.html` | PC ou tablet da expedição | Sugestões de saída, manda para a esteira, fila de motoboys, prontas, na rua |
| `cozinha.html` | 1 tablet/celular por esteira | Equipe da esteira (pizzaiolo + forneiro) e as saídas dela: montar → forno → pronta |
| `motoboy.html` | Celular de cada motoboy (sem a conta da pizzaria) | Cadastro pelo QR code, "Cheguei" (com GPS), posição na fila, aviso no celular com a tela apagada, rota no Google Maps, baixa de cada entrega |
| `equipe.html` | Qualquer aparelho | Cadastro de funcionários e PIN, esteiras ligadas, localização da pizzaria |

## 1. Banco (Supabase) — uma vez
1. Crie um projeto novo no Supabase (região São Paulo).
2. Abra **SQL Editor**, cole todo o `schema.sql` e clique **Run**.
3. Em **Authentication → Users → Add user**, crie a conta da pizzaria (ex.: equipe@papaleguas.com, senha forte). Marque "Auto confirm".
4. Em **Authentication → Sign In / Providers**, desligue "Allow new users to sign up" (ninguém de fora cria conta).
5. Em **Project Settings → API**, copie a **Project URL** e a chave **anon public**.

## 2. Site — uma vez
1. Cole a URL e a chave anon no `config.js`.
2. Suba a pasta para um repositório no GitHub e ligue o **GitHub Pages** (Settings → Pages → branch main). O endereço fica tipo `https://seuusuario.github.io/papaleguas/`.
3. Em cada aparelho, abra o endereço, entre com a conta da pizzaria e escolha a tela. No celular do motoboy, use "Adicionar à tela inicial".

## 3. Extensão do Chrome (PC da expedição)
Recarregue a extensão nova (v0.2) em `chrome://extensions`, clique em **Detalhes → Opções da extensão** e preencha URL, chave anon, e-mail e senha. Ela passa a mandar os pedidos do Anota AI para o banco.

## 4. Motoboys: cadastro pelo QR code e aviso com a tela apagada — uma vez
1. **SQL Editor**: cole todo o `atualizacao-motoboy.sql` e clique **Run**.
2. **Edge Functions → Deploy a new function → Via Editor**: nome `avisar-motoboy`, cole o `supabase/functions/avisar-motoboy/index.ts` e clique **Deploy**. Depois, nos detalhes da função, **desligue "Verify JWT"** (quem chama é o próprio banco).
3. **Edge Functions → Secrets**: crie `VAPID_PUBLIC` (o mesmo valor que está no `config.js`) e `VAPID_PRIVATE` (a chave privada que o Claude te passou; não coloque no GitHub).
4. `equipe.html`: imprima o **QR code** e cole na pizzaria.
5. O motoboy lê o QR, se cadastra (nome, telefone e PIN), você aprova em `equipe.html` e ele toca **"Ativar avisos no celular"**. No iPhone, antes ele precisa **Adicionar à Tela de Início** e abrir pelo ícone (iOS 16.4 ou mais novo).

## Primeiro uso
1. `equipe.html`: cadastre pizzaiolos, forneiros e motoboys (motoboy com PIN), ligue as esteiras do dia e, de dentro da pizzaria, toque em "Usar a localização deste aparelho".
2. Em cada tablet da cozinha: escolha a esteira e quem está nela.
3. Motoboys: se cadastram pelo QR code, você aprova, e eles tocam "Cheguei". Em outro celular, entram com o mesmo telefone + PIN.

## O que fica registrado (para medir e achar erros)
- Cada saída: horário de criação, quem montou (pizzaiolo) e quando, quem colocou no forno (forneiro) e quando, quando ficou pronta, qual motoboy levou, quando saiu e quando voltou.
- Cada entrega: horário e posição GPS da baixa — com o tempo isso vira o mapa exato de cada endereço.
- Nome e telefone de cliente **não** são guardados.
