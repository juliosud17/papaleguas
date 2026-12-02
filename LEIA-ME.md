# Sistema Papaleguas — expedição, cozinha e motoboys

Quatro telas que conversam em tempo real pelo Supabase:

| Tela | Onde abre | Para quê |
|---|---|---|
| `expedicao.html` | PC ou tablet da expedição | Sugestões de saída, manda para a esteira, fila de motoboys, prontas, na rua |
| `cozinha.html` | 1 tablet/celular por esteira | Equipe da esteira (pizzaiolo + forneiro) e as saídas dela: montar → forno → pronta |
| `motoboy.html` | Celular de cada motoboy | "Cheguei" (com GPS), posição na fila, aviso da vez, rota no Google Maps, baixa de cada entrega |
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
Recarregue a extensão nova (v0.4.1) em `chrome://extensions`, clique em **Detalhes → Opções da extensão** e preencha URL, chave anon, e-mail e senha. Ela passa a mandar os pedidos do Anota AI para o banco.

## Primeiro uso
1. `equipe.html`: cadastre pizzaiolos, forneiros e motoboys (motoboy com PIN), ligue as esteiras do dia e, de dentro da pizzaria, toque em "Usar a localização deste aparelho".
2. Em cada tablet da cozinha: escolha a esteira e quem está nela.
3. Motoboys: entram com nome + PIN e tocam "Cheguei".

## O que fica registrado (para medir e achar erros)
- Cada saída: horário de criação, quem montou (pizzaiolo) e quando, quem colocou no forno (forneiro) e quando, quando ficou pronta, qual motoboy levou, quando saiu e quando voltou.
- Cada entrega: horário e posição GPS da baixa — com o tempo isso vira o mapa exato de cada endereço.
- Nome do cliente **não** é guardado. O telefone vai só para o motoboy poder ligar e é apagado depois de 16 horas.
