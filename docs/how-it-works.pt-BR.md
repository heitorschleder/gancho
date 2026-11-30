# Como funciona

Guia de estudo: o que cada parte faz, por que foi feita assim e o que perguntariam numa entrevista sobre ela.

## O problema

Quem implementa um receptor de webhook trabalha às cegas. O Vintém manda o evento, o app responde alguma coisa,
e para saber o que aconteceu é preciso caçar log nos dois lados. As perguntas são sempre as mesmas: chegou? a
assinatura bateu? o que o app respondeu? o remetente vai tentar de novo? O gancho fica no meio do caminho e
responde as quatro numa página.

## O caminho de um pedido

1. `server.ts` recebe qualquer método em qualquer caminho fora de `/_gancho/`.
2. Lê o corpo como bytes, com teto de 1 MiB. Passou disso, responde `413` e não guarda nada.
3. Monta um `CapturedRequest`: cabeçalhos na ordem de chegada (vêm de `req.rawHeaders`, não do objeto
   `req.headers`, que junta e reordena) e o corpo como `Buffer`.
4. Confere a assinatura (`signature.ts`) e guarda na memória (`store.ts`).
5. Sem alvo, responde `--respond` (200). Com alvo, repassa (`relay.ts`) e responde conforme o modo.
6. O `store` avisa os ouvintes; a página recebe o aviso por SSE e busca a lista de novo.

## A assinatura (Standard Webhooks)

O Vintém assina `webhook-id.webhook-timestamp.corpo` com HMAC-SHA256, usando como chave os bytes do segredo
`whsec_…` decodificado de base64. O cabeçalho é `webhook-signature: v1,<base64>`, e pode trazer várias
assinaturas separadas por espaço (rotação de segredo): basta uma bater.

Pontos que caem em entrevista:

- **Bytes crus.** A conta é feita sobre o corpo exatamente como chegou. Se o receptor fizer `JSON.parse` e
  depois `JSON.stringify`, um espaço a menos muda o HMAC. Há um teste para isso.
- **Comparação em tempo constante.** `timingSafeEqual` leva o mesmo tempo acerte ou erre o primeiro byte.
  Com `===`, quem mede o tempo de resposta descobre a assinatura byte a byte.
- **Janela de 5 minutos.** O timestamp entra na conta, então não dá para trocá-lo. Recusar o que está a mais de
  5 minutos do relógio local impede que alguém regrave um pedido antigo (replay attack). O gancho mostra
  `Expired` e quantos minutos de diferença.

## Proxy ou ack

O ponto principal do projeto. Se o gancho respondesse sempre `200`, o Vintém daria a entrega por concluída
mesmo com o app fora do ar, e o caminho de retentativa nunca seria testado. Por isso o padrão é **proxy**: o
gancho espera o app e devolve ao remetente o status, os cabeçalhos e o corpo do app. Se o app não responde,
o gancho responde no lugar dele com o código que um proxy de verdade usaria:

| Situação | Resposta ao remetente | O que a página mostra |
|---|---|---|
| App respondeu | o status do app | o status |
| Conexão recusada | `502` | `Refused` |
| Passou de `--timeout` | `504` | `Timed out` |

O modo **ack** responde na hora e repassa depois. Serve para app lento de propósito, quando o remetente tem
prazo curto.

Verificado na prática: com o app parado, o Vintém recebeu `502` do gancho e agendou a próxima tentativa.

## O que não passa adiante

Cabeçalhos *hop-by-hop* (`host`, `connection`, `content-length`, `transfer-encoding`…) valem para uma conexão
só; o `fetch` cria os dele. O resto vai igual, inclusive os `webhook-*`, senão o app não conseguiria conferir a
assinatura. Na volta, o `fetch` já descompactou o corpo, então o `content-encoding` do app é descartado; se
fosse repassado, o remetente tentaria descompactar um corpo que já está aberto.

## Proteção contra laço

Se alguém configurar `--target` apontando para o próprio gancho, cada pedido geraria outro, sem fim. Todo pedido
repassado leva `gancho-hop: 1`; um pedido que chega com esse cabeçalho recebe `508 Loop Detected` e não é
guardado. Um salto e para.

## Replay

Reenvia os mesmos bytes e o mesmo `webhook-id`. É de propósito: um receptor correto deduplica pelo id, e o
replay é o jeito mais rápido de testar isso. Depois de 5 minutos a assinatura expira, como aconteceria com
uma retentativa atrasada de verdade.

## A página

- **Sem framework.** É uma tela de duas colunas. Um módulo TypeScript monta o DOM, e os estilos usam os tokens
  do Trama (copiados, ADR 0003).
- **Dado capturado é hostil.** Qualquer um que alcance a porta manda o que quiser. Tudo entra na página por
  `textContent`, nunca `innerHTML`, e a página vai com `Content-Security-Policy: default-src 'self'`. O teste
  e2e manda `<img onerror>` e `<script>` e confere que nada executa.
- **SSE, não WebSocket.** A página só precisa ouvir; `EventSource` reconecta sozinho. Quando reconecta (o
  gancho reiniciou), recarrega tudo.
- **CSRF.** Sem login, uma página maliciosa aberta no navegador poderia mandar `POST` para
  `localhost:9000/_gancho/api/...`. Mudanças com `Origin` de outro host recebem `403`.
- **DNS rebinding.** Uma página em `evil.example` pode trocar o próprio DNS para 127.0.0.1 e passar a ler o
  inspetor como se fosse a mesma origem; aí o teste de `Origin` não ajuda, porque `Origin` e `Host` dizem
  `evil.example`. Por isso `/_gancho/*` só responde quando o `Host` é `localhost`, `127.0.0.1`, `[::1]`,
  o `--host` ou um nome do `--allow-host`. Os caminhos de captura aceitam qualquer nome.
- **Celular.** Abaixo de 900 px aparece uma coluna por vez; o `#req_…` na URL decide qual.

## Perguntas prováveis

- *Por que guardar na memória?* É uma ferramenta local; o pedido só interessa enquanto alguém olha. Sem banco,
  sobe em um segundo. O custo: reiniciou, perdeu.
- *E se o corpo for binário?* Fica guardado como bytes e a API manda em base64 (`encoding: "base64"`), com um
  aviso na página.
- *Como os testes sobem servidores?* Porta `0`: o sistema escolhe uma livre, e cada teste tem o seu gancho e
  o seu app falso.
