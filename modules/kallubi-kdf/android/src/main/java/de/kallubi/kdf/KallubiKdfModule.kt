package de.kallubi.kdf

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.PKCS5S2ParametersGenerator
import org.bouncycastle.crypto.generators.SCrypt
import org.bouncycastle.crypto.params.KeyParameter
import java.util.Arrays

/**
 * Schlüssel-Ableitung nativ (Bouncy Castle) statt in JS (Hermes ohne JIT).
 * Gleiche Parameter, gleiches Ergebnis wie @noble/hashes (Differenztest in security/kdf-difftest, Selbsttest in crypto.ts).
 * Läuft auf einem Hintergrund-Faden, der JS-Faden bleibt frei.
 * Karl-OK B5 (3.12.): Passwort, Salz und Ergebnis reisen als Bytes (Uint8Array ↔ ByteArray), nie als Text (kein unveränderlicher
 * String mit dem Schlüssel im Speicher). Die Eingabe-Kopien hier werden nach Gebrauch genullt; JS nullt seine Puffer selbst.
 * Grenzen wie in crypto.ts (log2N 10..17 – 10 nur für den Selbsttest –, r=8, p=1, Schlüssel 32/64 Byte, Passwort ≤ 4096, Salz ≤ 64 Byte).
 */
class KallubiKdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KallubiKdf")

    AsyncFunction("scrypt") Coroutine { pw: ByteArray, salt: ByteArray, log2n: Int, r: Int, p: Int, dkLen: Int ->
      try {
        require(log2n in 10..17 && r == 8 && p == 1 && (dkLen == 32 || dkLen == 64)) { "bad params" }
        require(pw.size <= 4096 && salt.size <= 64) { "bad input" }
        withContext(Dispatchers.Default) { SCrypt.generate(pw, salt, 1 shl log2n, r, p, dkLen) }
      } finally { Arrays.fill(pw, 0) }
    }

    AsyncFunction("pbkdf2Sha256") Coroutine { pw: ByteArray, salt: ByteArray, iterations: Int, dkLen: Int ->
      try {
        require(iterations in 1..1_000_000 && (dkLen == 32 || dkLen == 64)) { "bad params" }
        require(pw.size <= 4096 && salt.size <= 64) { "bad input" }
        withContext(Dispatchers.Default) {
          val g = PKCS5S2ParametersGenerator(SHA256Digest())
          g.init(pw, salt, iterations)
          (g.generateDerivedParameters(dkLen * 8) as KeyParameter).key
        }
      } finally { Arrays.fill(pw, 0) }
    }
  }
}
