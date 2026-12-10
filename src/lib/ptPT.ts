/**
 * Converte termos comuns do português do Brasil para o português de Portugal.
 * Usado em dados importados (imagens ou sistemas em pt-BR) e nos textos da lâmina,
 * para que valores antigos ou digitados em pt-BR saiam em pt-PT.
 */
const TERMOS_PT_BR: ReadonlyArray<readonly [string, string]> = [
  ['status cadastral', 'estado de registo'], ['ações cadastrais', 'ações de registo'], ['dados cadastrais', 'dados de registo'],
  ['administração cadastral', 'administração de registo'],
  ['hospedagem não informada', 'alojamento não informado'], ['hospedagem selecionada', 'alojamento selecionado'],
  ['múltiplas hospedagens', 'múltiplos alojamentos'],
  ['da hospedagem', 'do alojamento'], ['na hospedagem', 'no alojamento'], ['a hospedagem', 'o alojamento'], ['uma hospedagem', 'um alojamento'],
  ['hospedagens', 'alojamentos'], ['hospedagem', 'alojamento'],
  ['café da manhã', 'pequeno-almoço'],
  ['seguro-viagem', 'seguro de viagem'],
  ['o salvamento', 'a gravação'], ['do salvamento', 'da gravação'], ['no salvamento', 'na gravação'],
  ['salvamento', 'gravação'], ['salvando', 'a guardar'], ['salvar', 'guardar'],
  ['salve', 'guarde'],
  ['salvos', 'guardados'], ['salvas', 'guardadas'], ['salvo', 'guardado'], ['salva', 'guardada'],
  ['excluindo', 'a eliminar'], ['excluídos', 'eliminados'], ['excluídas', 'eliminadas'],
  ['excluído', 'eliminado'], ['excluída', 'eliminada'], ['exclusão', 'eliminação'], ['excluir', 'eliminar'], ['exclua', 'elimine'],
  ['deletando', 'a eliminar'], ['deletados', 'eliminados'], ['deletadas', 'eliminadas'],
  ['deletado', 'eliminado'], ['deletada', 'eliminada'], ['deletar', 'eliminar'],
  ['cadastrando', 'a registar'], ['cadastrados', 'registados'], ['cadastradas', 'registadas'],
  ['cadastrado', 'registado'], ['cadastrada', 'registada'], ['cadastrar', 'registar'], ['cadastre', 'registe'],
  ['cadastrais', 'de registo'], ['cadastral', 'de registo'], ['cadastros', 'registos'], ['cadastro', 'registo'],
  ['registrando', 'a registar'], ['registrados', 'registados'], ['registradas', 'registadas'],
  ['registrado', 'registado'], ['registrada', 'registada'], ['registrar', 'registar'],
  ['registros', 'registos'], ['registro', 'registo'],
  ['gerencie', 'gere'], ['gerenciamento', 'gestão'], ['gerenciando', 'a gerir'], ['gerenciar', 'gerir'],
  ['usuários', 'utilizadores'], ['usuário', 'utilizador'],
  ['anônimos', 'anónimos'], ['anônimo', 'anónimo'], ['anônima', 'anónima'],
  ['equipes', 'equipas'], ['equipe', 'equipa'],
  ['esta tela', 'este ecrã'], ['nesta tela', 'neste ecrã'], ['desta tela', 'deste ecrã'],
  ['a tela', 'o ecrã'], ['da tela', 'do ecrã'], ['na tela', 'no ecrã'], ['uma tela', 'um ecrã'],
  ['telas', 'ecrãs'], ['tela', 'ecrã'],
  ['arquivos', 'ficheiros'], ['arquivo', 'ficheiro'],
  ['baixando', 'a transferir'], ['baixe', 'transfira'], ['baixar', 'transferir'],
  ['trens', 'comboios'], ['trem', 'comboio'],
  ['ônibus', 'autocarro'], ['celular', 'telemóvel'],
  ['contatos', 'contactos'], ['contato', 'contacto'],
  ['endereços', 'moradas'], ['endereço', 'morada'],
  ['vôos', 'voos'], ['vôo', 'voo'],
  ['aluguel', 'aluguer'],
  ['parcelamento', 'pagamento em prestações'], ['parcelado', 'em prestações'], ['parcelada', 'em prestações'],
  ['parcelas', 'prestações'], ['parcela', 'prestação'],
  ['digitando', 'a escrever'], ['digite', 'escreva'], ['digitar', 'escrever'],
  ['configurações', 'definições'],
  ['seção', 'secção'],
  ['compartilhando', 'a partilhar'], ['compartilhados', 'partilhados'], ['compartilhadas', 'partilhadas'],
  ['compartilhado', 'partilhado'], ['compartilhada', 'partilhada'], ['compartilhar', 'partilhar'],
  ['gênero', 'género'],
  ['ida/volta', 'ida e volta'],
  ['tem certeza', 'tem a certeza'],
  ['confira', 'verifique'], ['revise', 'reveja'],
  ['deseja', 'pretende'],
  ['Você está prestes a', 'Está prestes a'], ['Você pode', 'Pode'], ['você pode', 'pode'], ['Você tem', 'Tem'], ['você tem', 'tem'],
  ['senha', 'palavra-passe'], ['conectar', 'ligar'], ['conectado', 'ligado'], ['conexão', 'ligação'],
  ['sua conexão', 'a sua ligação'], ['sua sessão', 'a sua sessão'], ['acesse', 'aceda'], ['registrará', 'registará'],
  ['está sendo', 'está a ser'], ['estão sendo', 'estão a ser'],
  ['fazendo', 'a fazer'],
  ['carregando', 'a carregar'], ['atualizando', 'a atualizar'], ['enviando', 'a enviar'],
  ['processando', 'a processar'], ['gerando', 'a gerar'], ['buscando', 'a procurar'],
  ['pesquisando', 'a pesquisar'], ['criando', 'a criar'], ['cancelando', 'a cancelar'],
  ['aguardando', 'a aguardar'], ['removendo', 'a remover'], ['abrindo', 'a abrir'],
  ['fechando', 'a fechar'], ['confirmando', 'a confirmar'], ['finalizando', 'a finalizar'],
  ['importando', 'a importar'], ['extraindo', 'a extrair'], ['analisando', 'a analisar'],
  ['calculando', 'a calcular'], ['voltando', 'a voltar'],
  ['setar', 'definir'],
  ['pra', 'para'],
];

const escapeRegExp = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const REGRAS = [...TERMOS_PT_BR]
  .sort((a, b) => b[0].length - a[0].length)
  .map(([br, pt]) => ({
    re: new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(br)}(?![\\p{L}\\p{N}_])`, 'giu'),
    pt,
  }));

const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

export function toPtPT(texto: string): string {
  let saida = texto;
  for (const { re, pt } of REGRAS) {
    saida = saida.replace(re, (encontrado) => {
      if (encontrado.length > 1 && encontrado === encontrado.toUpperCase()) return pt.toUpperCase();
      const inicial = encontrado.charAt(0);
      return inicial === inicial.toUpperCase() && inicial !== inicial.toLowerCase() ? maiuscula(pt) : pt;
    });
  }
  return saida;
}

export function toPtPTDeep<T>(valor: T): T {
  if (typeof valor === 'string') return toPtPT(valor) as T;
  if (Array.isArray(valor)) return valor.map(toPtPTDeep) as T;
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(Object.entries(valor).map(([chave, item]) => [chave, toPtPTDeep(item)])) as T;
  }
  return valor;
}
