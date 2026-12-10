// Leitura do corpo JSON das rotas de envio pesado (foto, assinatura,
// equipamento). Com o celular perdendo sinal no meio do envio, o servidor lê
// só metade do corpo e a leitura falha com "aborted" (ou JSON cortado). Isso é
// problema de rede, não defeito do Sistema: responde 400 e NÃO escreve
// console.error (o monitor de erros registraria como erro do app).
import { NextResponse } from 'next/server';

export const MSG_ENVIO_INTERROMPIDO = 'O envio foi interrompido ou chegou incompleto. Confira o sinal e tente de novo.';

// `corpo` é `any` de propósito: é o mesmo tipo que `request.json()` devolve, e cada
// rota valida os campos que usa.
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function lerCorpoJson(
  request: Request
): Promise<{ corpo: any; resposta?: undefined } | { corpo?: undefined; resposta: NextResponse }> {
  try {
    return { corpo: await request.json() };
  } catch {
    return { resposta: NextResponse.json({ error: MSG_ENVIO_INTERROMPIDO }, { status: 400 }) };
  }
}
