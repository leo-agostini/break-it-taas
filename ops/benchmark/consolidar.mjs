#!/usr/bin/env node
// Junta calibration.csv + results_enriched.csv (+ limit_reason) num CSV em português.
// Saídas: resultados_consolidados.csv e dicionario_colunas.csv (separador ';', decimal ',', UTF-8 com BOM).
// Uso: node ops/benchmark/postprocess.mjs && node ops/benchmark/consolidar.mjs [outDir]
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2] ?? new URL('./out', import.meta.url).pathname
const parse = (f) => {
  const [head, ...rows] = readFileSync(join(dir, f), 'utf8').trim().split('\n')
  const cols = head.split(',')
  return rows.map((l) => {
    const c = l.split(',').map((x) => x.replace(/^"|"$/g, ''))
    return Object.fromEntries(cols.map((k, i) => [k, c[i]]))
  })
}
const calib = parse('calibration.csv')
const summary = parse('summary_final.csv')
const results = parse('results_enriched.csv')

const sn = (v) => (v === 'true' ? 'Sim' : v === 'false' ? 'Não' : v === true ? 'Sim' : v === false ? 'Não' : v)
const num = (v) => String(v).replace('.', ',')
const LANG = { node: 'Node.js (Fastify)', go: 'Go', python: 'Python (FastAPI)', rust: 'Rust' }
const LIMIT = {
  target: 'Alvo (CPU do alvo saturou)',
  sender: 'Gerador de carga (limite inferior)',
  inconclusive: 'Inconclusivo (limite inferior)',
}

// [coluna PT, função que extrai o valor, unidade, descrição]
const COLS = [
  ['cenario', () => 'misto', '-', 'Cenário de teste. "misto" = cada iteração executa 10 requisições da API de feed: 5 GET /feed (4 com os parâmetros padrão e 1 com limit=100), 3 GET /posts/8 e 2 POST (POST /posts e POST /posts/7/likes), todas no mesmo cenário. Ver docs/pt-BR/05-operations/benchmark-capacidade.md.'],
  ['linguagem', (r) => LANG[r.lang], '-', 'Implementação da API alvo (mesma API em 4 linguagens), rodando em contêiner Docker.'],
  ['vcpu_alvo', (r) => r.vcpu, 'vCPU', 'Limite de CPU do contêiner alvo (1 a 4 vCPU). Memória fixa em 512 MiB.'],
  ['repeticao', (r) => r.rep, '1 a 10', 'Número da repetição. Após achar a taxa na calibração, ela é executada 10 vezes para medir reprodutibilidade.'],
  ['taxa_calibrada_iter_s', (r, c) => c.found_iter_rate, 'iterações/s', 'Maior taxa de chegada de iterações encontrada pela calibração (dobra enquanto CPU do alvo < 70%; depois reduz o acréscimo pela metade até o limite). Igual para as 10 repetições da mesma linguagem/vCPU.'],
  ['taxa_repeticao_iter_s', (r, c) => c.repeat_iter_rate, 'iterações/s', 'Taxa realmente usada nas repetições = taxa calibrada × fator de recuo (margem para evitar operar exatamente no limite).'],
  ['fator_recuo', (r, c) => c.backoff, 'razão', 'Fator aplicado à taxa calibrada para obter a taxa das repetições (0,95 = 95%).'],
  ['rps_calibracao', (r, c) => c.found_rps, 'req/s', 'Vazão medida (requisições por segundo, janela de medição) na sonda final da calibração.'],
  ['cpu_alvo_calibracao_pct', (r, c) => c.target_cpu_pct, '%', 'Uso de CPU do alvo na sonda final da calibração, normalizado pela CPU utilizável (Node e Python usam 1 processo; Go e Rust usam todas as vCPU).'],
  ['p95_calibracao_ms', (r, c) => c.p95_ms, 'ms', 'Latência p95 na sonda final da calibração.'],
  ['sondas_calibracao', (r, c) => c.probes, 'contagem', 'Quantidade de sondas (execuções de 60 s) usadas na busca de calibração (máximo 12).'],
  ['calibracao_convergiu', (r, c) => sn(c.converged), 'Sim/Não', 'Sim = a busca refinou o limite até a precisão de 5%. Não = esgotou as 12 sondas sem convergir (o gerador de carga saturou antes).'],
  ['fator_limitante', (r, c, s) => LIMIT[s.limit_reason], 'categoria', 'O que limitou a medição. "Alvo" = CPU do alvo chegou a ≥ 85% (capacidade real da API). "Gerador de carga" = o k6 (4 vCPU) não conseguiu gerar mais carga e a CPU do alvo ficou < 70%: o valor é apenas um LIMITE INFERIOR da capacidade do alvo. "Inconclusivo" = CPU entre 70% e 85%, sem convergência.'],
  ['taxa_usada_iter_s', (r) => r.rate, 'iterações/s', 'Taxa de iterações por segundo efetivamente configurada nesta repetição (constant-arrival-rate do k6).'],
  ['vazao_rps', (r) => r.achieved_rps, 'req/s', 'Requisições por segundo atendidas, medidas só na janela de medição (40 s, sem o aquecimento). Esperado ≈ taxa × 10 requisições por iteração.'],
  ['cpu_alvo_pct', (r) => r.target_cpu_pct, '%', 'Uso médio de CPU do contêiner alvo na janela de medição, normalizado (100% = toda a CPU utilizável pela implementação).'],
  ['cpu_gerador_pct', (r) => r.sender_cpu_pct, '%', 'Uso médio de CPU do nó que executa o k6 (gerador de carga, 4 vCPU), descontada a carga ociosa do nó.'],
  ['mem_alvo_media_mib', (r) => r.target_mem_mean_mib, 'MiB', 'Memória média do contêiner alvo na janela de medição (limite 512 MiB).'],
  ['mem_alvo_pico_mib', (r) => r.target_mem_peak_mib, 'MiB', 'Pico de memória do contêiner alvo na janela de medição.'],
  ['mem_gerador_media_mib', (r) => r.sender_mem_mean_mib, 'MiB', 'Memória média do nó do gerador de carga (k6) na janela de medição (limite do pod: 2048 MiB).'],
  ['mem_gerador_pico_mib', (r) => r.sender_mem_peak_mib, 'MiB', 'Pico de memória do gerador de carga na janela de medição.'],
  ['alvo_morto_por_oom', (r) => sn(r.oom_killed), 'Sim/Não', 'Sim = o contêiner alvo foi encerrado por falta de memória (OOM) durante a execução. Em todas as 160 repetições: Não.'],
  ['aquecimento_s', (r) => r.warmup_s, 's', 'Duração do aquecimento no início de cada execução (20 s), excluído de latência, erros, vazão, CPU e memória.'],
  ['medicao_s', (r) => r.measure_s, 's', 'Duração da janela de medição (40 s). Total da execução: 60 s.'],
  ['latencia_p50_ms', (r) => r.p50_ms, 'ms', 'Mediana da latência das requisições (janela de medição).'],
  ['latencia_p95_ms', (r) => r.p95_ms, 'ms', 'Percentil 95 da latência (95% das requisições foram mais rápidas que isso).'],
  ['latencia_p99_ms', (r) => r.p99_ms, 'ms', 'Percentil 99 da latência.'],
  ['taxa_erro', (r) => r.error_rate, 'fração (0 a 1)', 'Fração de requisições com falha (janela de medição). 0 = nenhuma falha.'],
  ['iteracoes_descartadas', (r) => r.dropped_iterations, 'contagem', 'Iterações que o k6 não conseguiu iniciar a tempo (por falta de VUs/CPU do gerador), contadas na execução inteira, incluindo o aquecimento.'],
  ['iteracoes_descartadas_pct', (r) => r.dropped_pct, '%', 'Iterações descartadas ÷ total planejado (taxa × 60 s). Abaixo de 0,5% considera-se a repetição saudável.'],
  ['gerador_limitado_k6', (r) => sn(r.generator_limited), 'Sim/Não', 'Alerta estrito do orquestrador: Sim se houve QUALQUER iteração descartada, CPU do gerador > 90% ou memória do gerador > 90% de 2 GiB. É mais sensível que a coluna seguinte.'],
  ['gerador_limitante', (r) => sn(r.sender_bound), 'Sim/Não', 'Critério usado na análise: Sim se descartadas > 0,5%, CPU do gerador > 90% ou memória do gerador > 90% de 2 GiB.'],
  ['id_execucao', (r) => r.testRunId, 'UUID', 'Identificador da execução no Break It TaaS (permite rastrear o resultado completo no sistema).'],
]

const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
const isText = new Set(['cenario', 'linguagem', 'calibracao_convergiu', 'fator_limitante', 'alvo_morto_por_oom', 'gerador_limitado_k6', 'gerador_limitante', 'id_execucao'])
const rows = results.map((r) => {
  const c = calib.find((x) => x.lang === r.lang && x.vcpu === r.vcpu)
  const s = summary.find((x) => x.lang === r.lang && x.vcpu === r.vcpu)
  return COLS.map(([name, fn]) => {
    const v = fn(r, c, s)
    return isText.has(name) ? q(v) : num(v)
  }).join(';')
})
const BOM = '﻿'
writeFileSync(join(dir, 'resultados_consolidados.csv'), BOM + [COLS.map(([n]) => n).join(';'), ...rows].join('\r\n') + '\r\n')
writeFileSync(
  join(dir, 'dicionario_colunas.csv'),
  BOM + ['coluna;unidade;descricao', ...COLS.map(([n, , u, d]) => [n, q(u), q(d)].join(';'))].join('\r\n') + '\r\n',
)
console.log(`resultados_consolidados.csv: ${rows.length} linhas, ${COLS.length} colunas; dicionario_colunas.csv`)
