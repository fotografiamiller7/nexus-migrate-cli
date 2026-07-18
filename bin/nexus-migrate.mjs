#!/usr/bin/env node
/**
 * nexus-migrate — CLI oficial do Nexus Pro
 * Migra um banco Lovable Cloud (Postgres/Supabase) para um Supabase próprio.
 *
 * Uso:
 *   npx github:<user>/nexus-migrate-cli <token>
 *
 * O <token> é um base64 de um JSON:
 *   { helperUrl, accessKey, sourceRef, targetUrl, targetServiceRole, targetDbUrl }
 *
 * Nenhum segredo é gravado no repositório: o token é fornecido em runtime
 * e expira quando o wizard é fechado.
 */

import { spawn, spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TAG = "[nexus-migrate]";

function log(msg) {
  console.log(`${TAG} ${msg}`);
}
function errLog(msg) {
  console.error(`${TAG} ${msg}`);
}

function usage() {
  console.log(
    [
      "",
      "Uso:",
      "  npx github:<user>/nexus-migrate-cli <token>",
      "",
      "O <token> é gerado pelo wizard do Nexus Pro e expira ao fechá-lo.",
      "",
    ].join("\n")
  );
}

function fail(msg) {
  errLog(`ERRO: ${msg}`);
  process.exit(1);
}

/** Decodifica e valida o token base64 -> objeto. */
function parseToken(raw) {
  let decoded;
  try {
    decoded = Buffer.from(raw, "base64").toString("utf8");
  } catch {
    fail("token inválido: não foi possível decodificar base64.");
  }

  let obj;
  try {
    obj = JSON.parse(decoded);
  } catch {
    fail("token inválido: conteúdo não é um JSON válido.");
  }

  const required = [
    "helperUrl",
    "accessKey",
    "sourceRef",
    "targetUrl",
    "targetServiceRole",
    "targetDbUrl",
  ];
  const missing = required.filter((k) => !obj || !obj[k]);
  if (missing.length) {
    fail(`token inválido: campos ausentes -> ${missing.join(", ")}`);
  }
  return obj;
}

/** Garante que um binário existe no PATH. */
function ensureBinary(bin) {
  const probe = spawnSync(bin, ["--version"], { stdio: "ignore" });
  if (probe.error) {
    fail(
      `'${bin}' não encontrado. Instale o PostgreSQL client tools 15+ ` +
        `(pg_dump/psql) e garanta que estão no PATH.`
    );
  }
}

/** Chamada ao helper endpoint. */
async function callHelper(helperUrl, accessKey, action) {
  let res;
  try {
    res = await fetch(helperUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-access-key": accessKey,
      },
      body: JSON.stringify({ action }),
    });
  } catch (e) {
    fail(`falha de rede ao contatar o helper (${action}): ${e.message}`);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    fail(`helper respondeu ${res.status} para '${action}'. ${text}`.trim());
  }

  try {
    return await res.json();
  } catch {
    return {};
  }
}

/** Executa um comando fazendo streaming do stdout/stderr. */
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    child.stdout.on("data", (d) => process.stdout.write(d));
    child.stderr.on("data", (d) => process.stderr.write(d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} saiu com código ${code}`));
    });
  });
}

/** pg_dump com redirecionamento de stdout para arquivo. */
function dumpToFile(sourceDbUrl, outFile) {
  return new Promise((resolve, reject) => {
    const args = [
      "--no-owner",
      "--no-privileges",
      "--schema=public",
      "--data-only",
      "--column-inserts",
      sourceDbUrl,
    ];
    const out = createWriteStream(outFile);
    const child = spawn("pg_dump", args, { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(out);
    child.stderr.on("data", (d) => process.stderr.write(d));
    child.on("error", reject);
    child.on("close", (code) => {
      out.close();
      if (code === 0) resolve();
      else reject(new Error(`pg_dump saiu com código ${code}`));
    });
  });
}

async function main() {
  const token = process.argv[2];
  if (!token) {
    usage();
    process.exit(1);
  }

  log("Iniciando migração Lovable Cloud → Supabase próprio.");

  ensureBinary("pg_dump");
  ensureBinary("psql");

  const cfg = parseToken(token);
  log(`Origem (sourceRef): ${cfg.sourceRef}`);
  log(`Destino: ${cfg.targetUrl}`);

  // 1. Obter a DATABASE_URL de origem via helper.
  log("Solicitando credenciais de origem ao helper...");
  const helperResp = await callHelper(cfg.helperUrl, cfg.accessKey, "get_db_url");
  const sourceDbUrl = helperResp.databaseUrl || helperResp.database_url || helperResp.url;
  if (!sourceDbUrl) {
    fail("helper não retornou a DATABASE_URL de origem.");
  }
  log("Credenciais de origem obtidas.");

  const dumpFile = join(tmpdir(), `nexus-dump-${process.pid}.sql`);
  let ok = false;

  try {
    // 2. Dump da origem.
    log(`Executando pg_dump → ${dumpFile}`);
    await dumpToFile(sourceDbUrl, dumpFile);
    log("Dump concluído.");

    // 3. Restore no destino.
    log("Aplicando dump no banco de destino (psql)...");
    await run("psql", [cfg.targetDbUrl, "-v", "ON_ERROR_STOP=1", "-f", dumpFile]);
    log("Restore concluído com sucesso.");
    ok = true;
  } catch (e) {
    errLog(`Falha durante a migração: ${e.message}`);
  } finally {
    // Limpa o dump temporário (contém dados).
    await unlink(dumpFile).catch(() => {});
    // 4. Revoga a access key independentemente do resultado.
    log("Revogando access key temporária...");
    await callHelper(cfg.helperUrl, cfg.accessKey, "revoke").catch(() => {
      errLog("Aviso: não foi possível confirmar a revogação da access key.");
    });
  }

  if (ok) {
    log("Migração finalizada com sucesso. ✔");
    process.exit(0);
  } else {
    fail("Migração não concluída. Veja as mensagens acima.");
  }
}

main().catch((e) => {
  fail(e?.message || String(e));
});
