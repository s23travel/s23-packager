import React, { useEffect, useState, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { packagesService } from '../../services/packagesService';
import { quotationsService } from '../../services/quotationsService';
import { Package } from '../../types';
import { StatusBadge } from '../../components/common/Badge';
import { FeedbackBanner } from '../../components/common/FeedbackBanner';
import { Pagination } from '../../components/common/Pagination';
import { calculatePricePerPerson, formatMoney } from '../../services/financeService';

const PAGE_SIZE = 10;

/**
 * Preço por pessoa consolidado do pacote.
 * Prefere o valor persistido no resumo financeiro e recorre ao cálculo
 * determinístico a partir do preço de venda e dos passageiros.
 */
const getPricePerPerson = (pkg: Package): number => {
  const financials = pkg.data?.financials;
  const stored = financials?.pricePerPerson;

  if (typeof stored === 'number' && stored > 0) {
    return stored;
  }

  const salePrice =
    typeof financials?.salePrice === 'number'
      ? financials.salePrice
      : financials?.priceTotal?.amount ?? 0;

  if (salePrice <= 0) {
    return 0;
  }

  return calculatePricePerPerson(salePrice, pkg.data?.passengers);
};

/**
 * Data de início no formato dd/mm/aaaa a partir do ISO `YYYY-MM-DD`,
 * sem passar por Date para não deslocar o dia pelo fuso horário.
 */
const formatStartDate = (iso?: string): string => {
  if (!iso) return '—';
  const [year, month, day] = iso.split('-');
  if (!year || !month || !day) return iso;
  return `${day}/${month}/${year}`;
};

export const PackagesListPage: React.FC = () => {
  const navigate = useNavigate();
  const [packages, setPackages] = useState<Package[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [cloningId, setCloningId] = useState<string | null>(null);

  const loadPackages = async () => {
    try {
      setLoading(true);
      const data = await packagesService.listPackages();
      setPackages(data);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Falha ao carregar pacotes.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPackages();
  }, []);

  const handleCloneToQuotation = async (pkg: Package) => {
    try {
      setCloningId(pkg.id);
      setFeedback(null);
      const newQuote = await quotationsService.createQuotationFromPackage(pkg.id);
      navigate(`/cotacoes/${newQuote.id}/editar`, {
        state: { message: `Cotação ${newQuote.reference} criada com sucesso a partir de "${pkg.name}".` },
      });
    } catch (err: any) {
      setFeedback({ type: 'error', message: `Erro ao criar cotação: ${err.message}` });
      setCloningId(null);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(`Tem a certeza que pretende eliminar o pacote "${name}"?`)) return;
    try {
      await packagesService.deletePackage(id);
      setFeedback({ type: 'success', message: `Pacote "${name}" eliminado com sucesso.` });
      setPackages((prev) => prev.filter((p) => p.id !== id));
    } catch (err: any) {
      setFeedback({ type: 'error', message: `Erro ao eliminar pacote: ${err.message}` });
    }
  };

  const filteredPackages = useMemo(() => {
    if (!searchTerm.trim()) return packages;
    const term = searchTerm.toLowerCase();
    return packages.filter((pkg) => {
      const name = pkg.name?.toLowerCase() || '';
      const ref = pkg.reference?.toLowerCase() || '';
      const curr = pkg.base_currency?.toLowerCase() || '';
      const hotel = pkg.data?.lodging?.[0]?.name?.toLowerCase() || '';
      const dest = pkg.data?.destination?.toLowerCase() || pkg.data?.lodging?.[0]?.destination?.toLowerCase() || '';
      const origin = pkg.data?.origin?.toLowerCase() || '';
      return name.includes(term) || ref.includes(term) || curr.includes(term) || dest.includes(term) || hotel.includes(term) || origin.includes(term);
    });
  }, [packages, searchTerm]);

  const [currentPage, setCurrentPage] = useState(1);

  // Reset da página ao alterar termo de busca
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const totalPages = Math.ceil(filteredPackages.length / PAGE_SIZE) || 1;

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const endIndex = Math.min(startIndex + PAGE_SIZE, filteredPackages.length);
  const paginatedPackages = useMemo(() => {
    return filteredPackages.slice(startIndex, endIndex);
  }, [filteredPackages, startIndex, endIndex]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Pacotes de viagem</h1>
          <p className="page-subtitle">
            Catálogo operacional de pacotes base para geração de cotações personalizadas.
          </p>
        </div>
        <Link to="/pacotes/novo" className="btn btn-primary">
          + Novo Pacote
        </Link>
      </div>

      {feedback && (
        <FeedbackBanner
          type={feedback.type}
          message={feedback.message}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {loading ? (
        <div className="card">
          <div className="loading-state">
            <p>A carregar catálogo de pacotes...</p>
          </div>
        </div>
      ) : packages.length === 0 ? (
        <div className="placeholder-view">
          <h3>Nenhum pacote registado</h3>
          <p>Registe o primeiro pacote base para começar a emitir cotações personalizadas.</p>
          <Link to="/pacotes/novo" className="btn btn-primary">
            Registar primeiro pacote
          </Link>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {/* Barra de Pesquisa e Filtros */}
          <div className="table-toolbar">
            <div className="search-input-wrapper">
              <span className="search-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </span>
              <input
                type="text"
                className="search-input"
                placeholder="Buscar por nome, ref, destino..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <div className="table-counter">
              {filteredPackages.length > 0 ? (
                <>
                  Mostrando <strong>{startIndex + 1}–{endIndex}</strong> de {filteredPackages.length} pacote(s)
                  {searchTerm.trim() && filteredPackages.length !== packages.length ? ` (de ${packages.length} total)` : ''}
                </>
              ) : (
                <>0 pacotes encontrados</>
              )}
            </div>
          </div>

          {filteredPackages.length === 0 ? (
            <div style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              Nenhum pacote encontrado para "<strong>{searchTerm}</strong>".
            </div>
          ) : (
            <>
              <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Referência</th>
                    <th>Nome do pacote</th>
                    <th>Origem</th>
                    <th>Destino e duração</th>
                    <th>Data</th>
                    <th>Status</th>
                    <th>Preço por pessoa</th>
                    <th style={{ textAlign: 'right' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedPackages.map((pkg) => {
                    const destination = pkg.data?.destination || pkg.data?.lodging?.[0]?.destination || pkg.data?.lodging?.[0]?.name || '—';
                    const origin = pkg.data?.origin || '—';
                    const duration = pkg.data?.dates?.durationDays ? `${pkg.data.dates.durationDays} dias` : null;
                    const pricePerPerson = getPricePerPerson(pkg);

                    return (
                      <tr key={pkg.id}>
                        <td>
                          <Link to={`/pacotes/${pkg.id}`} className="table-link-highlight">
                            <code>{pkg.reference}</code>
                          </Link>
                        </td>
                        <td>
                          <Link to={`/pacotes/${pkg.id}`} className="table-link-title">
                            {pkg.name}
                          </Link>
                        </td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
                          {origin}
                        </td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
                          <span>{destination}</span>
                          {duration && <span style={{ color: 'var(--text-muted)' }}> • {duration}</span>}
                        </td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
                          {formatStartDate(pkg.data?.dates?.startDate)}
                        </td>
                        <td>
                          <StatusBadge status={pkg.status} />
                        </td>
                        <td>
                          {pricePerPerson > 0 ? (
                            <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
                              {formatMoney(pricePerPerson, pkg.base_currency)}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="table-actions">
                            <button
                              type="button"
                              className="btn btn-sm btn-action-primary"
                              onClick={() => handleCloneToQuotation(pkg)}
                              disabled={cloningId === pkg.id}
                              title="Emitir nova cotação a partir deste pacote"
                            >
                              {cloningId === pkg.id ? 'A criar...' : 'Novo'}
                            </button>
                            <Link to={`/pacotes/${pkg.id}`} className="btn btn-sm btn-secondary">
                              Ver
                            </Link>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger-outline"
                              onClick={() => handleDelete(pkg.id, pkg.name)}
                            >
                              Eliminar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
              {filteredPackages.length > PAGE_SIZE && (
                <Pagination
                  currentPage={safePage}
                  totalPages={totalPages}
                  onPageChange={setCurrentPage}
                  totalItems={filteredPackages.length}
                  pageSize={PAGE_SIZE}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
