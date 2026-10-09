# HMAC Explicado (para Este Projeto)

## 1. O que é HMAC?

**HMAC** significa Hash-based Message Authentication Code (Código de Autenticação de Mensagem Baseado em Hash).

É uma forma de verificar:
1. **Integridade**: a mensagem não foi modificada
2. **Autenticidade**: o remetente conhece o segredo compartilhado

Ele **não** criptografa a mensagem.
Apenas comprova que "este payload é autêntico e não foi alterado".

---

## 2. Fórmula do HMAC (Conceitual)

Dados:
- mensagem `M`
- chave secreta `K`
- função de hash (aqui, SHA-256)

Saída do HMAC:
`HMAC_SHA256(K, M)`

Se remetente e destinatário calcularem o mesmo valor, a mensagem é confiável.

---

## 3. Como Usamos HMAC Aqui

No callback do runner:
- O runner monta o JSON do payload de callback.
- O runner calcula a assinatura usando o segredo compartilhado.
- O runner envia:
  - `X-Runner-Timestamp`
  - `X-Runner-Signature`

O backend recebe o callback e:
- Recalcula a assinatura esperada a partir de timestamp + payload + segredo
- Compara com a assinatura fornecida
- Rejeita o callback em caso de divergência

Por quê:
- Impedir callbacks de conclusão forjados.
- Impedir alteração acidental ou maliciosa do payload.

---

## 4. Nossos Objetivos de Segurança

O HMAC neste fluxo protege contra:
- callbacks falsos de conclusão
- resumos de resultado modificados em trânsito

O timestamp ajuda a reduzir o risco da janela de replay (dependendo da política de validação).

---

## 5. Por que HMAC em Vez de JWT ou mTLS Aqui?

Para este callback interno:
- HMAC é simples, leve e suficiente para um modelo de confiança por segredo compartilhado.
- Não é necessário um ciclo de vida de emissão de tokens.
- É fácil de implementar no runner em shell e no backend.

Tradeoff:
- O segredo compartilhado precisa ser protegido e rotacionado operacionalmente.

---

## 6. Pseudocódigo Mínimo

### Lado do runner
```text
payload = JSON.stringify(callbackBody)
timestamp = unixTimeSeconds()
signature = HMAC_SHA256(secret, timestamp + "." + payload)
send headers:
  X-Runner-Timestamp: timestamp
  X-Runner-Signature: "sha256=" + hex(signature)
```

### Lado do backend
```text
read timestamp, signature, rawBody
expected = HMAC_SHA256(secret, timestamp + "." + rawBody)
if constantTimeCompare(signature, expected) == false:
    reject (401/403)
else:
    accept callback
```

---

## 7. Boas Práticas de Implementação

- Usar **comparação em tempo constante** para evitar ataques de temporização.
- Validar o frescor do timestamp (janela de replay).
- Manter o segredo compartilhado em gerenciamento seguro de env/secrets.
- Rotacionar segredos periodicamente.
- Registrar tentativas de verificação falhas para auditoria.

---

## 8. Erros Comuns

- Assinar o JSON já parseado em vez dos bytes do corpo bruto (formatação/ordem podem mudar).
- Não incluir o timestamp nos dados assinados.
- Comparar assinaturas com comparação de string comum.
- Expor o segredo compartilhado em logs ou arquivos de configuração.
- Usar janelas de replay muito longas.

---

## 9. Relação com Nosso Ciclo de Vida de Testes

Sem HMAC:
- Qualquer ator capaz de chamar o endpoint interno poderia falsificar uma execução bem-sucedida.

Com HMAC:
- Apenas o runner confiável, que possui o segredo, pode finalizar o estado da execução e persistir o resultado.

É por isso que a autenticação do callback é parte crítica da confiabilidade e da confiança na execução assíncrona de testes de carga.

---

## 10. Resumo para Defesa do Trabalho (Versão Curta)

"Usamos HMAC-SHA256 para autenticar o callback do runner para o backend.
Cada callback inclui um timestamp e uma assinatura sobre timestamp+payload.
O backend verifica a assinatura com o segredo compartilhado antes de atualizar o estado da execução.
Isso garante integridade e autenticidade dos dados de conclusão do teste em nosso pipeline de execução distribuída."
