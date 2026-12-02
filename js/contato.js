// Formulário de contato: grava a mensagem no banco (sancocore.enviar_contato), que
// a coloca na fila humana do atendimento. Limite contra abuso no próprio banco.
(() => {
  const form = document.getElementById('form-contato');
  const confirmacao = document.getElementById('contato-confirmacao');
  const S = window.SC;
  if (!form) return;
  const aviso = (t) => { const a = document.getElementById('aviso'); a.hidden = !t; a.textContent = t || ''; };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim();
    const dados = { p_nome: v('nome'), p_email: v('email'), p_assunto: v('assunto'), p_mensagem: v('mensagem') };
    if (!dados.p_nome || !dados.p_assunto || !dados.p_mensagem) { aviso('Preencha nome, assunto e mensagem.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dados.p_email)) { aviso('Digite um e-mail válido.'); return; }
    if (!S) { aviso('Não foi possível enviar agora. Use o WhatsApp ao lado.'); return; }
    const botao = document.getElementById('contato-enviar');
    botao.disabled = true;
    const { error } = await S.sb.rpc('enviar_contato', dados);
    botao.disabled = false;
    if (error) {
      aviso(/muitas mensagens/.test(error.message || '') ? 'Muitas mensagens em pouco tempo. Tente de novo mais tarde ou use o WhatsApp.'
                                                         : 'Não foi possível enviar agora. Tente de novo ou use o WhatsApp ao lado.');
      return;
    }
    aviso('');
    form.reset();
    form.hidden = true;
    if (confirmacao) confirmacao.classList.add('is-visible');
  });
})();
