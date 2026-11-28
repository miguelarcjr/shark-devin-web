import { NextResponse } from 'next/server';
import { authenticateStackSpot, loadSharkConfig, tokenStorage } from 'shark-sdk';
import { getKernel } from '@/kernel/kernel';
import { getDecryptedAiProviderCredentials, getEffectiveAiProviderSettings } from '@/kernel/provider-factory';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const kernel = getKernel();
    const effective = getEffectiveAiProviderSettings(kernel.db);
    const decrypted = getDecryptedAiProviderCredentials(kernel.db);
    const cfg = loadSharkConfig(process.cwd()) as Record<string, any>;

    const realm =
      (typeof body.realm === 'string' && body.realm.trim()) ||
      effective.stackspot.realm ||
      '';
    const clientId =
      (typeof body.clientId === 'string' && body.clientId.trim()) ||
      decrypted.stackspot.clientId ||
      (typeof cfg.stackspot?.clientId === 'string' ? cfg.stackspot.clientId.trim() : '');
    const clientKey =
      (typeof body.clientKey === 'string' && body.clientKey.trim()) ||
      decrypted.stackspot.clientKey ||
      (typeof cfg.stackspot?.clientKey === 'string' ? cfg.stackspot.clientKey.trim() : '');

    if (!realm || !clientId || !clientKey) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Informe Realm, Client ID e Client Key para autenticar no StackSpot.'
        },
        { status: 400 }
      );
    }

    const tokens = await authenticateStackSpot(realm, clientId, clientKey);
    await tokenStorage.saveToken(realm, tokens.access_token, clientId, clientKey, tokens.expires_in);

    return NextResponse.json({
      ok: true,
      realm,
      expiresIn: tokens.expires_in,
      message: 'Autenticado com sucesso no StackSpot AI!'
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error: err?.message || 'Falha na autenticação OAuth2 do StackSpot.'
      },
      { status: 400 }
    );
  }
}
