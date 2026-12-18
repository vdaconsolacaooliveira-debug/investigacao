// iSafe — criação de usuários e redefinição de senha (senha provisória).
// Só a conta gestora iSafe ou o Administrador da empresa podem usar.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Senha provisória legível: sem 0/O, 1/l/I
function gerarSenha(): string {
  const letras = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const nums = '23456789';
  const b = crypto.getRandomValues(new Uint8Array(10));
  let s = '';
  for (let i = 0; i < 7; i++) s += letras[b[i] % letras.length];
  for (let i = 7; i < 10; i++) s += nums[b[i] % nums.length];
  return s;
}

function chaveServico(): string {
  const legado = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legado) return legado;
  try { return Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'))[0] as string; } catch { return ''; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return resp({ erro: 'Método não permitido.' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const publica = Deno.env.get('SUPABASE_ANON_KEY') || req.headers.get('apikey') || '';
  const autorizacao = req.headers.get('Authorization') || '';
  const comoUsuario = createClient(url, publica, {
    global: { headers: { Authorization: autorizacao } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const servidor = createClient(url, chaveServico(), { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const token = autorizacao.replace(/^Bearer\s+/i, '');
    const { data: { user: eu }, error: eLogin } = await servidor.auth.getUser(token);
    if (eLogin || !eu) return resp({ erro: 'Sua sessão expirou. Entre de novo.' }, 401);

    const corpo = await req.json().catch(() => ({}));
    const empresa = String(corpo.empresa_id || '');
    if (!empresa) return resp({ erro: 'Empresa não informada.' }, 400);

    const { data: pode } = await comoUsuario.rpc('pode_gerenciar', { p_empresa: empresa });
    if (!pode) return resp({ erro: 'Você não pode gerenciar usuários desta empresa.' }, 403);

    // ── Criar usuário (ou dar acesso a quem já tem login) ──
    if (corpo.acao === 'criar') {
      const email = String(corpo.email || '').trim().toLowerCase();
      const nome = String(corpo.nome || '').trim().replace(/\s+/g, ' ');
      const papel = corpo.papel === 'admin' ? 'admin' : 'padrao';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return resp({ erro: 'E-mail inválido.' }, 400);

      const { data: existente } = await servidor.from('perfis').select('id,nome').eq('email', email).maybeSingle();
      let perfilId: string, senha: string | null = null, novo = false;
      if (existente) {
        perfilId = existente.id;
      } else {
        if (nome.split(' ').length < 2) return resp({ erro: 'Informe nome e sobrenome.' }, 400);
        senha = gerarSenha();
        const { data, error } = await servidor.auth.admin.createUser({
          email, password: senha, email_confirm: true, user_metadata: { nome },
        });
        if (error || !data.user) return resp({ erro: 'Não foi possível criar o login: ' + (error?.message || '') }, 400);
        perfilId = data.user.id; novo = true;
        await servidor.from('perfis').update({ nome, trocar_senha: true }).eq('id', perfilId);
      }
      const { error: eMembro } = await comoUsuario.rpc('adicionar_membro', { p_empresa: empresa, p_perfil: perfilId, p_papel: papel });
      if (eMembro) {
        if (novo) await servidor.auth.admin.deleteUser(perfilId);
        return resp({ erro: eMembro.message }, 400);
      }
      return resp({ ok: true, novo, senha, nome: existente?.nome || nome, email });
    }

    // ── Redefinir senha (gera nova senha provisória) ──
    if (corpo.acao === 'redefinir_senha') {
      const alvo = String(corpo.perfil_id || '');
      if (alvo === eu.id) return resp({ erro: 'Para trocar a sua própria senha, use "Trocar minha senha".' }, 400);
      const [{ data: acessos }, { data: alvoPerfil }, { data: euPerfil }] = await Promise.all([
        servidor.from('membros').select('empresa_id').eq('perfil_id', alvo),
        servidor.from('perfis').select('super_admin,nome').eq('id', alvo).maybeSingle(),
        servidor.from('perfis').select('super_admin').eq('id', eu.id).maybeSingle(),
      ]);
      if (!alvoPerfil || !(acessos || []).some((m) => m.empresa_id === empresa)) {
        return resp({ erro: 'Usuário não encontrado nesta empresa.' }, 404);
      }
      if (!euPerfil?.super_admin && (alvoPerfil.super_admin || (acessos || []).length > 1)) {
        return resp({ erro: 'Este usuário também acessa outra empresa. Só a conta gestora iSafe pode redefinir a senha dele.' }, 403);
      }
      const senha = gerarSenha();
      const { error } = await servidor.auth.admin.updateUserById(alvo, { password: senha });
      if (error) return resp({ erro: 'Não foi possível redefinir: ' + error.message }, 400);
      await servidor.from('perfis').update({ trocar_senha: true }).eq('id', alvo);
      return resp({ ok: true, senha, nome: alvoPerfil.nome });
    }

    return resp({ erro: 'Ação desconhecida.' }, 400);
  } catch (e) {
    return resp({ erro: 'Erro no servidor: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
});
