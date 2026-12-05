import { useEffect, useMemo, useRef, useState } from 'react';
import './App.css';

const steps = [
  { title: 'Achat des matières', short: 'Matières', share: 40 },
  { title: 'Production du lot', short: 'Production', share: 35 },
  { title: 'Livraison & solde', short: 'Livraison', share: 25 },
];

const money = (amount) =>
  `${new Intl.NumberFormat('fr-FR').format(amount)} DT`;

const emptyOrderDraft = {
  title: '',
  itemType: '',
  expectedQuantity: '',
  supplier: '',
  amount: '',
  deposit: '',
  buyerName: '',
  buyerTaxId: '',
  unitPrice: '',
  orderDate: '',
  paymentTermDays: '',
  deliveryDate: '',
};

const stepsForOrder = (order) => order.fundingModel === 'baya_demo'
  ? [
    {
      title: 'Matières',
      amountLabel: `${money(order.materialsReleasedAmount ?? 0).replace(/ DT$/, '')} / ${money(3000)} versés au fournisseur`,
    },
    { title: 'Production du lot', amountLabel: '4 lots de 25 · 150 DT par lot' },
    { title: 'Livraison et solde', amountLabel: '675 DT après réception confirmée' },
  ]
  : steps.map((step) => ({
    ...step,
    amountLabel: `${step.share}% du financement · ${money(Math.round(order.amount * step.share / 100))}`,
  }));

const isStepComplete = (order, index) => {
  if (order.fundingModel === 'baya_demo') {
    return index === 0
      ? Number(order.materialsReleasedAmount ?? 0) >= 3000
      : index === 1
        ? order.approvedLotCount === 4
        : order.receiptConfirmed;
  }
  return order.status === 'Terminée' || index < order.stage;
};

const stepState = (order, index, proof) => {
  if (order.fundingModel === 'baya_demo') {
    if (index === 0) {
      return `${money(order.materialsReleasedAmount ?? 0).replace(/ DT$/, '')} / ${money(3000)} versés au fournisseur`;
    }
    if (index === 1) {
      if (order.approvedLotCount === 4) return '4 lots approuvés';
      const currentLot = order.currentLotNumber || order.approvedLotCount + 1;
      if (proof?.productionLotNumber === currentLot && proof.status === 'pending_review') return `Lot ${currentLot}/4 · à vérifier`;
      if (proof?.productionLotNumber === currentLot && proof.status === 'rejected') return `Lot ${currentLot}/4 · preuve refusée`;
      return `Lot ${currentLot}/4 · preuve attendue`;
    }
    return order.receiptConfirmed
      ? 'Solde de 675 DT versé'
      : order.approvedLotCount === 4
        ? 'En attente de la réception boutique'
        : 'Après validation des quatre lots';
  }
  const isCurrent = order.status !== 'Terminée' && index === Math.min(order.stage, steps.length - 1);
  if (isStepComplete(order, index)) return 'Validée';
  if (isCurrent) {
    const currentProof = proof?.stage === order.stage ? proof : null;
    return currentProof?.status === 'pending_review'
      ? 'Preuve déposée'
      : currentProof?.status === 'rejected'
        ? 'Preuve refusée'
        : 'En attente de preuve';
  }
  return `${steps[index].share}% du montant`;
};

const toUiOrder = (order) => ({
  ...order,
  date: new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })
    .format(new Date(`${order.deliveryDate}T12:00:00`)),
  status: order.status === 'completed'
    ? 'Terminée'
    : order.status === 'review'
      ? 'À étudier'
      : 'En cours',
  proof: order.proof ?? null,
});

async function apiRequest(path, { token, ...options } = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Une erreur est survenue. Réessayez.');
  return data;
}

function App() {
  const match = window.location.pathname.match(/^\/shop\/([A-Za-z0-9_-]+)\/?$/);
  return match ? <PublicShopPage token={match[1]} /> : <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [activePage, setActivePage] = useState('overview');
  const [token, setToken] = useState(() => sessionStorage.getItem('arboun-token') || '');
  const [user, setUser] = useState(null);
  const [orders, setOrders] = useState([]);
  const [walletData, setWalletData] = useState(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState('');
  const [reviewProofs, setReviewProofs] = useState([]);
  const [reviewBayaOrders, setReviewBayaOrders] = useState([]);
  const [scoreAnalyses, setScoreAnalyses] = useState({});
  const [scoreAnalysisErrors, setScoreAnalysisErrors] = useState({});
  const [reviewError, setReviewError] = useState('');
  const [reviewDossierError, setReviewDossierError] = useState('');
  const [reviewNotes, setReviewNotes] = useState({});
  const [reanalyzingProofId, setReanalyzingProofId] = useState(null);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [isLoading, setIsLoading] = useState(Boolean(sessionStorage.getItem('arboun-token')));
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [dataError, setDataError] = useState('');
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authMode, setAuthMode] = useState('login');
  const [isRequestOpen, setIsRequestOpen] = useState(false);
  const [isOrderDocumentConsentOpen, setIsOrderDocumentConsentOpen] = useState(false);
  const [orderDocumentConsent, setOrderDocumentConsent] = useState(false);
  const [isReadingOrderDocument, setIsReadingOrderDocument] = useState(false);
  const [orderDocumentError, setOrderDocumentError] = useState('');
  const [orderDocumentReadComplete, setOrderDocumentReadComplete] = useState(false);
  const [orderDraft, setOrderDraft] = useState(emptyOrderDraft);
  const [isProofConsentOpen, setIsProofConsentOpen] = useState(false);
  const [proofVisionConsent, setProofVisionConsent] = useState(false);
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const [proofError, setProofError] = useState('');
  const [shopLink, setShopLink] = useState('');
  const fileInput = useRef(null);
  const orderDocumentInput = useRef(null);
  const selectedOrder = orders.find((order) => order.id === selectedOrderId) ?? orders[0] ?? null;
  const currentStep = selectedOrder ? Math.min(selectedOrder.stage, steps.length - 1) : 0;
  const progress = !selectedOrder
    ? 0
    : selectedOrder.status === 'Terminée'
    ? 100
    : selectedOrder.fundingModel === 'baya_demo'
      ? Math.round((selectedOrder.stage / 3) * 100)
      : steps.slice(0, selectedOrder.stage).reduce((total, step) => total + step.share, 0);

  const activeOrders = useMemo(
    () => orders.filter((order) => order.status !== 'Terminée'),
    [orders],
  );

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    Promise.all([
      apiRequest('/api/me', { token }),
      apiRequest('/api/orders', { token }),
    ])
      .then(async ([{ user: account }, { orders: loadedOrders }]) => {
        if (cancelled) return;
        setUser(account);
        setDataError('');
        setReviewError('');
        const mappedOrders = loadedOrders.map(toUiOrder);
        setOrders(mappedOrders);
        setSelectedOrderId((selectedId) => (
          mappedOrders.some((order) => order.id === selectedId)
            ? selectedId
            : mappedOrders[0]?.id ?? ''
        ));
        if (account.role === 'finance') {
          setActivePage('review');
          const [proofResult, dossierResult] = await Promise.allSettled([
            apiRequest('/api/review/proofs', { token }),
            apiRequest('/api/review/baya-orders', { token }),
          ]);
          if (!cancelled) {
            if (proofResult.status === 'fulfilled') {
              setReviewProofs(proofResult.value.proofs);
              setReviewError('');
            } else {
              setReviewProofs([]);
              setReviewError(proofResult.reason.message);
            }
            if (dossierResult.status === 'fulfilled') {
              setReviewBayaOrders(dossierResult.value.orders);
              setReviewDossierError('');
            } else {
              setReviewBayaOrders([]);
              setReviewDossierError(dossierResult.reason.message);
            }
          }
        } else {
          setActivePage('overview');
          setReviewProofs([]);
          setReviewBayaOrders([]);
          setReviewError('');
          setReviewDossierError('');
        }
      })
      .catch((error) => {
        if (cancelled) return;
        if (error.message.includes('Session') || error.message.includes('Authentification') || error.message.includes('Compte introuvable')) {
          signOut();
          setAuthError('Votre session a expiré. Connectez-vous à nouveau.');
        } else {
          setDataError(error.message);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => { cancelled = true; };
  }, [token, loadAttempt]);

  useEffect(() => {
    const bayaOrders = orders.filter((order) => order.fundingModel === 'baya_demo');
    if (!token || user?.role === 'finance' || bayaOrders.length === 0) {
      setScoreAnalyses({});
      setScoreAnalysisErrors({});
      return undefined;
    }

    let cancelled = false;
    Promise.all(bayaOrders.map(async (order) => {
      try {
        const { analysis } = await apiRequest(
          `/api/orders/${encodeURIComponent(order.id)}/analysis`,
          { token },
        );
        return [order.id, analysis, ''];
      } catch (error) {
        return [order.id, null, error.message];
      }
    })).then((results) => {
      if (cancelled) return;
      setScoreAnalyses(Object.fromEntries(results.map(([reference, analysis]) => [reference, analysis])));
      setScoreAnalysisErrors(Object.fromEntries(results.map(([reference, _analysis, error]) => [reference, error])));
    });

    return () => { cancelled = true; };
  }, [orders, token, user?.role]);

  useEffect(() => {
    if (!token || user?.role !== 'entrepreneur' || activePage !== 'wallet') return undefined;
    let cancelled = false;
    setWalletLoading(true);
    setWalletError('');
    apiRequest('/api/wallet', { token })
      .then(({ portfolio }) => {
        if (!cancelled) setWalletData(portfolio);
      })
      .catch((error) => {
        if (!cancelled) {
          setWalletData(null);
          setWalletError(error.message);
        }
      })
      .finally(() => {
        if (!cancelled) setWalletLoading(false);
      });
    return () => { cancelled = true; };
  }, [activePage, loadAttempt, token, user?.role]);

  function showNotice(message) {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 3500);
  }

  function openRequest() {
    setFormError('');
    setOrderDocumentError('');
    setOrderDocumentReadComplete(false);
    setOrderDraft(emptyOrderDraft);
    setIsRequestOpen(true);
  }

  function updateOrderDraft(event) {
    const { name, value } = event.target;
    setOrderDraft((current) => ({ ...current, [name]: value }));
  }

  function signOut() {
    sessionStorage.removeItem('arboun-token');
    setToken('');
    setOrders([]);
    setReviewProofs([]);
    setReviewBayaOrders([]);
    setReviewError('');
    setReviewDossierError('');
    setUser(null);
    setSelectedOrderId('');
  }

  async function submitAuth(event) {
    event.preventDefault();
    setAuthError('');
    setIsAuthBusy(true);
    const formData = new FormData(event.currentTarget);
    const credentials = {
      email: String(formData.get('email') ?? '').trim(),
      password: String(formData.get('password') ?? ''),
    };
    try {
      const { token: newToken } = await apiRequest(
        authMode === 'login' ? '/api/login' : '/api/register',
        { method: 'POST', body: JSON.stringify(credentials) },
      );
      sessionStorage.setItem('arboun-token', newToken);
      setIsLoading(true);
      setToken(newToken);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setIsAuthBusy(false);
    }
  }

  async function createRequest(event) {
    event.preventDefault();
    setFormError('');
    const amount = Number(orderDraft.amount);
    const deposit = Number(orderDraft.deposit);
    const expectedQuantity = Number(orderDraft.expectedQuantity);
    const unitPrice = Number(orderDraft.unitPrice);
    const title = orderDraft.title.trim();
    const itemType = orderDraft.itemType.trim();
    const supplier = orderDraft.supplier.trim();

    if (!title || !itemType || !supplier || !orderDraft.orderDate || !orderDraft.deliveryDate
      || !Number.isFinite(expectedQuantity) || !Number.isFinite(amount)
      || !Number.isFinite(deposit) || !Number.isFinite(unitPrice)) {
      setFormError('Complétez tous les champs avec des valeurs valides.');
      return;
    }
    if (!Number.isSafeInteger(expectedQuantity) || expectedQuantity < 1 || expectedQuantity > 1000000) {
      setFormError('La quantité attendue doit être un entier entre 1 et 1 000 000.');
      return;
    }
    if (amount < 100 || deposit < 0 || deposit >= amount) {
      setFormError('Le montant doit être d’au moins 100 DT et l’arboun doit être inférieur au montant.');
      return;
    }
    if (unitPrice <= 0 || Math.abs(unitPrice * expectedQuantity - amount) > 0.000001) {
      setFormError('Le montant doit être égal à la quantité multipliée par le prix unitaire.');
      return;
    }
    if (orderDraft.deliveryDate <= orderDraft.orderDate) {
      setFormError('La date de livraison doit être postérieure à la date de commande.');
      return;
    }

    try {
      const { order } = await apiRequest('/api/orders', {
        token,
        method: 'POST',
        body: JSON.stringify({
          title,
          itemType,
          expectedQuantity,
          supplier,
          amount,
          deposit,
          buyerName: orderDraft.buyerName,
          buyerTaxId: orderDraft.buyerTaxId,
          unitPrice,
          orderDate: orderDraft.orderDate,
          paymentTermDays: orderDraft.paymentTermDays === '' ? null : Number(orderDraft.paymentTermDays),
          deliveryDate: orderDraft.deliveryDate,
        }),
      });
      const mappedOrder = toUiOrder(order);
      setOrders((existing) => [mappedOrder, ...existing]);
      setSelectedOrderId(mappedOrder.id);
      setActivePage('orders');
      setIsRequestOpen(false);
      showNotice('Votre demande a été enregistrée.');
      setOrderDraft(emptyOrderDraft);
    } catch (error) {
      setFormError(error.message);
    }
  }

  async function submitOrderDocument(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setOrderDocumentError('');
    setOrderDocumentReadComplete(false);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setOrderDocumentError('Choisissez une image JPG, PNG ou WEBP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setOrderDocumentError('La photo doit faire 5 Mo maximum.');
      return;
    }

    const body = new FormData();
    body.append('document', file);
    body.append('consent', 'true');
    setIsReadingOrderDocument(true);
    try {
      const { document: extracted } = await apiRequest('/api/order-documents/analyze', {
        token,
        method: 'POST',
        body,
      });
      setOrderDraft((current) => ({
        ...current,
        title: extracted.article || current.title,
        itemType: extracted.article || current.itemType,
        expectedQuantity: extracted.quantite === null ? current.expectedQuantity : String(extracted.quantite),
        buyerName: extracted.acheteur || current.buyerName,
        buyerTaxId: extracted.matricule_fiscal || current.buyerTaxId,
        unitPrice: extracted.prix_unitaire === null ? current.unitPrice : String(extracted.prix_unitaire),
        amount: extracted.montant === null ? current.amount : String(extracted.montant),
        orderDate: extracted.date_commande || current.orderDate,
        deliveryDate: extracted.date_livraison || current.deliveryDate,
        paymentTermDays: extracted.delai_paiement_jours === null
          ? current.paymentTermDays
          : String(extracted.delai_paiement_jours),
      }));
      setOrderDocumentError('Lecture terminée. Vérifiez et corrigez chaque champ avant de continuer.');
      setOrderDocumentReadComplete(true);
    } catch (error) {
      const message = error.message.toLowerCase().includes('manuellement')
        ? error.message
        : `${error.message} Vous pouvez saisir les champs manuellement.`;
      setOrderDocumentError(message);
    } finally {
      setIsReadingOrderDocument(false);
    }
  }

  function acceptOrderDocumentConsent() {
    setIsOrderDocumentConsentOpen(false);
    setOrderDocumentConsent(true);
    orderDocumentInput.current?.click();
  }

  function openProofUpload() {
    setProofError('');
    setProofVisionConsent(false);
    setIsProofConsentOpen(true);
  }

  function chooseProofUpload(consent) {
    setProofVisionConsent(consent);
    setIsProofConsentOpen(false);
    fileInput.current?.click();
  }

  async function submitProof(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setProofError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setProofError('Choisissez une image JPG, PNG ou WEBP.');
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setProofError('La photo doit faire 5 Mo maximum.');
      event.target.value = '';
      return;
    }
    const formData = new FormData();
    formData.append('proof', file);
    formData.append('visionConsent', String(proofVisionConsent));
    event.target.value = '';
    try {
      const { proof } = await apiRequest(`/api/orders/${encodeURIComponent(selectedOrderId)}/proofs`, {
        token,
        method: 'POST',
        body: formData,
      });
      setOrders((existing) => existing.map((order) => (
        order.id === selectedOrderId ? {
          ...order,
          proof,
          productionLots: order.productionLots.map((lot) => (
            lot.lotNumber === proof.productionLotNumber
              ? { ...lot, status: 'pending_review' }
              : lot
          )),
        } : order
      )));
      showNotice(proof.visionStatus === 'unavailable'
        ? `Preuve enregistrée ; ${proof.visionReason || 'service indisponible'}, une revue manuelle est requise.`
        : proof.analysisReused
          ? 'Preuve enregistrée ; analyse déjà réalisée et résultat réutilisé.'
          : 'La preuve est enregistrée et en attente de vérification.');
    } catch (error) {
      setProofError(error.message);
    }
  }

  async function downloadProof(proof, reference = selectedOrderId) {
    try {
      const response = await fetch(
        `/api/orders/${encodeURIComponent(reference)}/proofs/${proof.id}/file`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Impossible de télécharger cette preuve.');
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = proof.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function acceptBayaOffer(reference) {
    try {
      await apiRequest(`/api/orders/${encodeURIComponent(reference)}/accept-offer`, {
        token,
        method: 'POST',
        body: JSON.stringify({}),
      });
      setLoadAttempt((attempt) => attempt + 1);
      showNotice('Offre acceptée. Aucun versement ne partira avant les trois validations.');
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function approveBayaDossier(reference) {
    try {
      await apiRequest(`/api/review/baya-orders/${encodeURIComponent(reference)}/approve`, {
        token,
        method: 'POST',
        body: JSON.stringify({}),
      });
      setLoadAttempt((attempt) => attempt + 1);
      showNotice('Dossier approuvé. Les versements restent soumis aux trois conditions.');
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function reanalyzeProof(proof) {
    setReanalyzingProofId(proof.id);
    try {
      const result = await apiRequest(`/api/review/proofs/${proof.id}/reanalyze`, {
        token,
        method: 'POST',
        body: JSON.stringify({}),
      });
      setLoadAttempt((attempt) => attempt + 1);
      showNotice(result.message || 'Analyse relancée.');
    } catch (error) {
      setLoadAttempt((attempt) => attempt + 1);
      showNotice(error.message);
    } finally {
      setReanalyzingProofId(null);
    }
  }

  async function decideProof(proof, decision) {
    const note = String(reviewNotes[proof.id] ?? '').trim();
    if (decision === 'rejected' && !note) {
      showNotice('Indiquez un motif avant de refuser cette preuve.');
      return;
    }

    try {
      await apiRequest(`/api/review/proofs/${proof.id}/decision`, {
        token,
        method: 'POST',
        body: JSON.stringify({ decision, note }),
      });
      setReviewNotes((current) => ({ ...current, [proof.id]: '' }));
      setLoadAttempt((attempt) => attempt + 1);
      showNotice(decision === 'approved' ? 'Preuve validée ; l’étape suivante est activée.' : 'Preuve refusée avec le motif enregistré.');
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function createShopLink(reference) {
    setShopLink('');
    try {
      const { token: shopToken } = await apiRequest(
        `/api/orders/${encodeURIComponent(reference)}/shop-link`,
        { token, method: 'POST' },
      );
      setShopLink(`${window.location.origin}/shop/${shopToken}`);
      showNotice('Lien boutique créé. Copiez-le et partagez-le avec l’acheteur.');
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function copyShopLink() {
    try {
      await navigator.clipboard.writeText(shopLink);
      showNotice('Lien boutique copié.');
    } catch (_error) {
      showNotice('La copie automatique est indisponible. Sélectionnez le lien affiché pour le copier.');
    }
  }

  if (isLoading) {
    return <div className="auth-page"><div className="auth-card auth-loading">Chargement de votre espace…</div></div>;
  }

  if (!token) {
    return <AuthPage
      mode={authMode}
      error={authError}
      busy={isAuthBusy}
      onSubmit={submitAuth}
      onModeChange={(mode) => { setAuthError(''); setAuthMode(mode); }}
    />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setActivePage(user?.role === 'finance' ? 'review' : 'overview'); }}>
          <span className="brand-mark">a</span>
          <span>arboun<span className="brand-period">.</span></span>
        </a>
        <div className="workspace-label">{user?.role === 'finance' ? 'ESPACE FINANCEUR' : 'ESPACE ENTREPRENEUR'}</div>
        <nav className="main-nav" aria-label="Navigation principale">
          {user?.role === 'finance' ? (
            <button className={activePage === 'review' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('review')}>
              <span className="nav-icon">✓</span> Revue des preuves
              <span className="nav-count">{reviewProofs.length}</span>
            </button>
          ) : <>
            <button className={activePage === 'overview' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('overview')}>
              <span className="nav-icon">⌂</span> Vue d’ensemble
            </button>
            <button className={activePage === 'orders' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('orders')}>
              <span className="nav-icon">▤</span> Mes commandes
              <span className="nav-count">{orders.length}</span>
            </button>
            <button className={activePage === 'passport' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('passport')}>
              <span className="nav-icon">◈</span> Mon passeport
            </button>
            <button className={activePage === 'wallet' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('wallet')}>
              <span className="nav-icon">▣</span> Mon portefeuille
            </button>
          </>}
        </nav>
        <div className="sidebar-help">
          <div className="help-symbol">?</div>
          <strong>Besoin d’aide ?</strong>
          <p>Notre équipe est là pour vous accompagner.</p>
          <button onClick={() => showNotice('Le support sera bientôt disponible.')}>Contacter l’équipe <span>→</span></button>
        </div>
        <div className="profile-switch">
          <div className="avatar">BD</div>
          <div className="profile-copy"><strong>{user?.role === 'finance' ? 'Financeur' : 'Mon compte'}</strong><span>{user?.email}</span></div>
          <button className="profile-menu" onClick={signOut} aria-label="Se déconnecter">↪</button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">{user?.role === 'finance' ? 'Espace financeur' : 'Espace entrepreneur'} <span>/</span> {pageTitle(activePage)}</div>
          <div className="topbar-actions">
            <span className="demo-label"><i /> Données synchronisées</span>
            <button className="notification-button" aria-label="Notifications" onClick={() => showNotice('Vous êtes à jour.')}>♧<i /></button>
            <div className="avatar avatar-small">BD</div>
          </div>
        </header>

        <div className="page-wrap">
          {user?.role === 'finance' && activePage === 'review' && (
            <ReviewPage
              proofs={reviewProofs}
              bayaOrders={reviewBayaOrders}
              error={reviewError}
              dossierError={reviewDossierError}
              notes={reviewNotes}
              onNoteChange={(id, value) => setReviewNotes((current) => ({ ...current, [id]: value }))}
              onDownload={downloadProof}
              onDecision={decideProof}
              onReanalyze={reanalyzeProof}
              reanalyzingProofId={reanalyzingProofId}
              onApproveDossier={approveBayaDossier}
              onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
            />
          )}
          {activePage === 'overview' && (
            selectedOrder ? <Overview
              activeOrders={activeOrders}
              orders={orders}
              selectedOrder={selectedOrder}
              progress={progress}
              currentStep={currentStep}
              onCreate={openRequest}
              onOpenOrders={() => setActivePage('orders')}
              onOpenPassport={() => setActivePage('passport')}
              onSelectOrder={(id) => { setSelectedOrderId(id); setShopLink(''); setActivePage('orders'); }}
            /> : <EmptyOrders error={dataError} onRetry={() => setLoadAttempt((attempt) => attempt + 1)} onCreate={openRequest} />
          )}
          {activePage === 'orders' && (
            selectedOrder ? <OrdersPage
              orders={orders}
              selectedOrder={selectedOrder}
              progress={progress}
              currentStep={currentStep}
              onCreate={openRequest}
              onSelect={(id) => { setSelectedOrderId(id); setShopLink(''); }}
              onUpload={openProofUpload}
              onDownloadProof={downloadProof}
              onCreateShopLink={createShopLink}
              onCopyShopLink={copyShopLink}
              shopLink={shopLink}
              proofError={proofError}
              onAcceptBayaOffer={acceptBayaOffer}
              scoreAnalysis={scoreAnalyses[selectedOrder.id]}
              scoreAnalysisError={scoreAnalysisErrors[selectedOrder.id]}
            /> : <EmptyOrders error={dataError} onRetry={() => setLoadAttempt((attempt) => attempt + 1)} onCreate={openRequest} />
          )}
          {activePage === 'passport' && <PassportPage
            orders={orders}
            onCreate={openRequest}
            onShare={() => showNotice('Passeport partagé avec la banque (simulation).')}
          />}
          {user?.role === 'entrepreneur' && activePage === 'wallet' && (
            <WalletPage
              portfolio={walletData}
              loading={walletLoading}
              error={walletError}
              onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
            />
          )}
        </div>
        <footer className="page-footer">
          <span>arboun<span className="brand-period">.</span> <span className="footer-copy">Finance inclusive, fondée sur la confiance.</span></span>
          <span>Prototype hackathon · 2026</span>
        </footer>
      </main>

      <input ref={fileInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={submitProof} />
      <input ref={orderDocumentInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={submitOrderDocument} />
      {notice && <div className="toast" role="status">{notice}</div>}
      {isRequestOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsRequestOpen(false); }}>
          <section className="request-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="modal-top">
              <div><span className="eyebrow">NOUVEAU PROJET</span><h2 id="modal-title">Financer une commande</h2></div>
              <button className="modal-close" aria-label="Fermer" onClick={() => setIsRequestOpen(false)}>×</button>
            </div>
            <p className="modal-intro">Décrivez votre besoin. Votre demande sera enregistrée dans votre espace.</p>
            <form onSubmit={createRequest}>
              <button type="button" className="button button-outline" disabled={isReadingOrderDocument} onClick={() => { setOrderDocumentError(''); setOrderDocumentReadComplete(false); setOrderDocumentConsent(false); setIsOrderDocumentConsentOpen(true); }}>
                {isReadingOrderDocument ? 'Lecture du bon…' : 'Photographier le bon de commande'}
              </button>
              {orderDocumentError && <p className={isReadingOrderDocument || orderDocumentReadComplete ? 'form-note' : 'form-error'} role={isReadingOrderDocument || orderDocumentReadComplete ? 'status' : 'alert'}>{orderDocumentError}</p>}
              <label>Que souhaitez-vous financer ?<input name="title" value={orderDraft.title} onChange={updateOrderDraft} placeholder="Ex. Tissus pour la nouvelle collection" required /></label>
              <label>Type d’article à produire<input name="itemType" value={orderDraft.itemType} onChange={updateOrderDraft} maxLength="160" placeholder="Ex. sacs tissés" required /></label>
              <label>Quantité attendue<input name="expectedQuantity" value={orderDraft.expectedQuantity} onChange={updateOrderDraft} type="number" min="1" max="1000000" step="1" placeholder="Ex. 25" required /></label>
              <label>Fournisseur<input name="supplier" value={orderDraft.supplier} onChange={updateOrderDraft} placeholder="Nom du fournisseur" required /></label>
              <label>Boutique acheteuse<input name="buyerName" value={orderDraft.buyerName} onChange={updateOrderDraft} maxLength="160" placeholder="Nom de la boutique" /></label>
              <label>Matricule fiscal<input name="buyerTaxId" value={orderDraft.buyerTaxId} onChange={updateOrderDraft} maxLength="64" placeholder="Matricule fiscal de la boutique" /></label>
              <div className="form-row">
                <label>Prix unitaire (DT)<input name="unitPrice" value={orderDraft.unitPrice} onChange={updateOrderDraft} type="number" min="0.001" step="0.001" placeholder="45" required /></label>
                <label>Montant de la commande (DT)<input name="amount" value={orderDraft.amount} onChange={updateOrderDraft} type="number" min="100" step="1" placeholder="4500" required /></label>
              </div>
              <div className="form-row">
                <label>Arboun versé (DT)<input name="deposit" value={orderDraft.deposit} onChange={updateOrderDraft} type="number" min="0" step="1" placeholder="450" required /></label>
                <label>Délai de paiement (jours)<input name="paymentTermDays" value={orderDraft.paymentTermDays} onChange={updateOrderDraft} type="number" min="0" max="36500" step="1" placeholder="45" /></label>
              </div>
              <div className="form-row">
                <label>Date de commande<input name="orderDate" value={orderDraft.orderDate} onChange={updateOrderDraft} type="date" required /></label>
                <label>Date de livraison prévue<input name="deliveryDate" value={orderDraft.deliveryDate} onChange={updateOrderDraft} type="date" required /></label>
              </div>
              <div className="form-note"><span>ⓘ</span> L’arboun est un acompte versé par le client pour confirmer sa commande. Il ne garantit pas l’obtention du financement.</div>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <div className="modal-actions">
                <button type="button" className="button button-quiet" onClick={() => setIsRequestOpen(false)}>Annuler</button>
                <button type="submit" className="button button-primary">Continuer <span>→</span></button>
              </div>
            </form>
          </section>
        </div>
      )}
      {isOrderDocumentConsentOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsOrderDocumentConsentOpen(false); }}>
          <section className="request-modal consent-modal" role="dialog" aria-modal="true" aria-labelledby="order-document-consent-title">
            <div className="modal-top">
              <div><span className="eyebrow">LECTURE DU BON DE COMMANDE</span><h2 id="order-document-consent-title">Confirmer l’envoi de la photo</h2></div>
              <button className="modal-close" aria-label="Fermer" onClick={() => setIsOrderDocumentConsentOpen(false)}>×</button>
            </div>
            <p className="modal-intro">La photo sera envoyée à Google Gemini pour extraire les informations visibles. Vérifiez et corrigez les champs préremplis. Si la lecture échoue, vous pourrez saisir les informations manuellement.</p>
            <label className="consent-choice">
              <input type="checkbox" checked={orderDocumentConsent} onChange={(event) => setOrderDocumentConsent(event.target.checked)} />
              <span>J’accepte l’envoi de cette photo à Google Gemini pour analyse. L’analyse peut être inexacte et ne prend aucune décision de financement.</span>
            </label>
            <div className="modal-actions consent-actions">
              <button type="button" className="button button-quiet" onClick={() => setIsOrderDocumentConsentOpen(false)}>Annuler</button>
              <button type="button" className="button button-primary" disabled={!orderDocumentConsent} onClick={acceptOrderDocumentConsent}>Accepter et photographier</button>
            </div>
          </section>
        </div>
      )}
      {isProofConsentOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsProofConsentOpen(false); }}>
          <section className="request-modal consent-modal" role="dialog" aria-modal="true" aria-labelledby="proof-consent-title">
            <div className="modal-top">
              <div><span className="eyebrow">DÉPÔT DE PREUVE</span><h2 id="proof-consent-title">Choisir le mode de vérification</h2></div>
              <button className="modal-close" aria-label="Fermer" onClick={() => setIsProofConsentOpen(false)}>×</button>
            </div>
            <p className="modal-intro">La photo sera conservée par Arboun. Vous pouvez choisir une analyse facultative ou demander uniquement une revue humaine.</p>
            <label className="consent-choice">
              <input type="checkbox" checked={proofVisionConsent} onChange={(event) => setProofVisionConsent(event.target.checked)} />
              <span>J’accepte que cette photo, le type d’article et la quantité attendue soient envoyés à Google Gemini pour analyse. Avec l’offre gratuite, Google peut utiliser ces données pour améliorer ses produits. Cette analyse est une suggestion et ne décide pas du financement.</span>
            </label>
            <div className="modal-actions consent-actions">
              <button type="button" className="button button-quiet" onClick={() => setIsProofConsentOpen(false)}>Annuler</button>
              <button type="button" className="button button-outline" onClick={() => chooseProofUpload(false)}>Revue manuelle uniquement</button>
              <button type="button" className="button button-primary" disabled={!proofVisionConsent} onClick={() => chooseProofUpload(true)}>Accepter et choisir la photo</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function pageTitle(page) {
  return ({ overview: 'Vue d’ensemble', orders: 'Mes commandes', passport: 'Mon passeport', wallet: 'Mon portefeuille', review: 'Revue des preuves' })[page];
}

function PublicShopPage({ token }) {
  const [shop, setShop] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiRequest(`/api/public/shop/${encodeURIComponent(token)}`)
      .then(({ shop: loadedShop }) => {
        if (!cancelled) {
          setShop(loadedShop);
          setError('');
        }
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message);
      });
    return () => { cancelled = true; };
  }, [token]);

  async function confirm(action) {
    setBusy(true);
    setError('');
    try {
      const { shop: updatedShop } = await apiRequest(
        `/api/public/shop/${encodeURIComponent(token)}/${action}`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setShop(updatedShop);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  if (!shop && !error) {
    return <main className="shop-page"><section className="shop-card"><p>Chargement de la commande…</p></section></main>;
  }

  if (!shop) {
    return <main className="shop-page"><section className="shop-card">
      <a className="brand shop-brand" href="/"><span className="brand-mark">a</span><span>arboun<span className="brand-period">.</span></span></a>
      <h1>Lien boutique indisponible</h1><p role="alert">{error}</p>
    </section></main>;
  }

  const canConfirmArboun = !shop.buyerArbounConfirmed;
  const canConfirmReceipt = shop.approvedLotCount === 4 && !shop.receiptConfirmed;

  return (
    <main className="shop-page">
      <section className="shop-card">
        <a className="brand shop-brand" href="/"><span className="brand-mark">a</span><span>arboun<span className="brand-period">.</span></span></a>
        <div className="eyebrow">CONFIRMATION DE COMMANDE</div>
        <h1>{shop.title}</h1>
        <p className="shop-subtitle">{shop.expectedQuantity} {shop.itemType.toLowerCase()} · {shop.buyerName} · Réf. {shop.reference}</p>

        <div className="shop-details">
          <div><span>Montant de la commande</span><strong>{money(shop.amount)}</strong></div>
          <div><span>Livraison prévue</span><strong>{new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date(`${shop.deliveryDate}T12:00:00`))}</strong></div>
          <div><span>{shop.receiptConfirmed
            ? 'Arboun déduit de la facture'
            : shop.buyerArbounConfirmed
              ? 'Arboun bloqué'
              : 'Arboun à bloquer'}</span><strong>{money(450)}</strong></div>
          <div><span>Reste à payer</span><strong>{money(shop.remainingAmount)} · {shop.paymentTermDays} jours après livraison</strong></div>
        </div>

        <section className="shop-lots" aria-label="Avancement des lots">
          <h2>Avancement des lots</h2>
          {shop.productionLots.map((lot) => (
            <div className="shop-lot-row" key={lot.lotNumber}>
              <span>Lot {lot.lotNumber}/4 · {lot.quantity} sacs</span>
              <strong>{lot.status === 'approved'
                ? lot.decisionType === 'demo_advance'
                  ? 'Approuvé · avance de démonstration'
                  : 'Approuvé'
                : lot.status === 'pending_review'
                  ? 'En vérification'
                  : lot.status === 'rejected'
                    ? 'À refaire'
                    : 'À venir'}</strong>
            </div>
          ))}
        </section>

        <section className="shop-rules" aria-labelledby="shop-rules-title">
          <h2 id="shop-rules-title">Règles de l’arboun (démonstration)</h2>
          <ol>
            <li>À la livraison, l’arboun de 450 DT est déduit de la facture : il reste 4 050 DT à payer, 45 jours après la livraison.</li>
            <li>Si la boutique annule la commande sans motif, l’arboun n’est pas remboursé.</li>
            <li>Si la commande n’est pas livrée, l’arboun est rendu à la boutique.</li>
          </ol>
        </section>

        <div className="shop-status" role="status">
          {!shop.buyerArbounConfirmed
            ? 'L’arboun boutique n’est pas encore déclaré.'
            : shop.receiptConfirmed
              ? 'Réception confirmée ; la dernière étape de financement est débloquée (simulation).'
              : shop.approvedLotCount === 4
                ? 'Les quatre lots sont approuvés. Vous pouvez confirmer la réception.'
               : shop.materialsReleased
                 ? `Arboun déclaré à 450 DT ; les conditions sont réunies et 750 DT sont débloqués pour le lot 1. ${shop.approvedLotCount}/4 lots approuvés.`
                 : `Arboun déclaré à 450 DT ; le financement attend encore les validations requises. ${shop.approvedLotCount}/4 lots approuvés.`}
        </div>

        {error && <p className="form-error" role="alert">{error}</p>}
        {canConfirmArboun && <button
          className="button button-primary shop-action"
          disabled={busy}
          onClick={() => confirm('confirm-arboun')}
        >
          {busy ? 'Confirmation…' : 'Je confirme et je bloque l’arboun de 450 DT'}
        </button>}
        {canConfirmReceipt && <button
          className="button button-primary shop-action"
          disabled={busy}
          onClick={() => confirm('confirm-receipt')}
        >
          {busy ? 'Confirmation…' : 'Je confirme la réception'}
        </button>}

        <p className="shop-disclaimer">Paiements simulés à des fins de démonstration. Aucun transfert d’argent réel n’est effectué. Cette page ne nécessite pas de compte.</p>
      </section>
    </main>
  );
}

function AuthPage({ mode, error, busy, onSubmit, onModeChange }) {
  const isRegister = mode === 'register';
  return (
    <main className="auth-page">
      <section className="auth-card">
        <a className="brand auth-brand" href="#" onClick={(event) => event.preventDefault()}>
          <span className="brand-mark">a</span><span>arboun<span className="brand-period">.</span></span>
        </a>
        <div className="eyebrow">{isRegister ? 'REJOINDRE ARBOUN' : 'ESPACE ENTREPRENEUR'}</div>
        <h1>{isRegister ? 'Créer mon compte' : 'Ravie de vous revoir'}</h1>
        <p className="auth-intro">{isRegister ? 'Inscrivez-vous pour suivre vos demandes et commandes.' : 'Connectez-vous pour retrouver vos demandes de financement.'}</p>
        <form className="auth-form" onSubmit={onSubmit}>
          <label>Adresse e-mail<input name="email" type="email" autoComplete="email" placeholder="vous@exemple.com" required /></label>
          <label>Mot de passe<input name="password" type="password" autoComplete={isRegister ? 'new-password' : 'current-password'} minLength={isRegister ? 8 : undefined} maxLength="72" placeholder={isRegister ? '8 caractères minimum' : 'Votre mot de passe'} required /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" className="button button-primary auth-submit" disabled={busy}>
            {busy ? 'Connexion…' : isRegister ? 'Créer mon compte' : 'Se connecter'} <span>→</span>
          </button>
        </form>
        <p className="auth-switch">
          {isRegister ? 'Vous avez déjà un compte ?' : 'Vous découvrez Arboun ?'}
          <button onClick={() => onModeChange(isRegister ? 'login' : 'register')}>{isRegister ? 'Se connecter' : 'Créer un compte'}</button>
        </p>
        <div className="auth-note"><span>ⓘ</span> Prototype hackathon. Vos identifiants sont utilisés uniquement pour cette application.</div>
      </section>
    </main>
  );
}

function EmptyOrders({ error, onRetry, onCreate }) {
  if (error) {
    return (
      <section className="empty-state panel">
        <div className="empty-symbol">!</div>
        <h1>Impossible de charger vos commandes</h1>
        <p>{error}</p>
        <button className="button button-outline" onClick={onRetry}>Réessayer <span>↻</span></button>
      </section>
    );
  }
  return (
    <section className="empty-state panel">
      <div className="empty-symbol">✳</div>
      <div className="eyebrow">VOTRE ESPACE ARBOUN</div>
      <h1>Bienvenue dans votre espace</h1>
      <p>Votre première demande de financement apparaîtra ici, avec son suivi par étapes.</p>
      <button className="button button-primary" onClick={onCreate}><span className="plus">＋</span> Créer une demande</button>
    </section>
  );
}

function ScoreAnalysis({ analysis, error = '', audience = 'finance' }) {
  if (error) {
    return <section className="score-analysis" aria-label="Analyse du dossier">
      <h3>Analyse du dossier</h3>
      <p className="score-analysis-error">Analyse indisponible : {error}</p>
    </section>;
  }
  if (!analysis) {
    return <section className="score-analysis" aria-label="Analyse du dossier">
      <h3>Analyse du dossier</h3>
      <p className="score-analysis-pending">Calcul de l’analyse…</p>
    </section>;
  }

  const buyerScore = analysis.buyer.score === null ? 'Non noté' : `${analysis.buyer.score} / 100`;
  const deliveryScore = analysis.delivery.status === 'floor'
    ? '65 / 100 · Plancher, sans historique'
    : `${analysis.delivery.score} / 100`;
  const recommendation = (rate) => rate === null ? 'Non déterminé' : `${rate} %`;
  const entrepreneurView = audience === 'entrepreneur';
  const reasons = entrepreneurView
    ? analysis.bayaReasons
    : [...analysis.buyer.reasons, ...analysis.delivery.reasons];
  const arbounLabel = entrepreneurView ? 'Arboun de la boutique :' : 'Arboun indicatif';
  const arbounValue = entrepreneurView
    ? `${recommendation(analysis.arbounRatePercent)}${analysis.arbounAmount === null ? '' : `, soit ${money(analysis.arbounAmount)}`}`
    : `${recommendation(analysis.arbounRatePercent)}${analysis.arbounAmount === null ? '' : ` · ${money(analysis.arbounAmount)}`}`;

  return (
    <section className="score-analysis" aria-label="Analyse du dossier">
      <div className="score-analysis-heading"><h3>Analyse du dossier</h3><span>{entrepreneurView
        ? analysis.eligible ? 'Dossier éligible' : 'Revue humaine nécessaire'
        : analysis.eligible ? 'Seuils indicatifs atteints' : 'Revue humaine nécessaire'}</span></div>
      <div className="score-analysis-grid">
        <div><span>Score acheteur</span><strong>{buyerScore}</strong></div>
        <div><span>Score livraison</span><strong>{deliveryScore}</strong></div>
        <div><span>Lots recommandés</span><strong>{analysis.recommendedLots ?? 'Non admissible'}</strong></div>
        <div><span>{arbounLabel}</span><strong>{arbounValue}</strong></div>
        <div><span>{entrepreneurView ? 'Assurance :' : 'Prime · taux uniquement'}</span><strong>{entrepreneurView
          ? `${recommendation(analysis.premiumRatePercent)}, incluse dans le coût`
          : recommendation(analysis.premiumRatePercent)}</strong></div>
        <div><span>Coût · net Baya</span><strong>{money(analysis.financingCost)} · {money(analysis.sellerNetAmount)}</strong></div>
      </div>
      <div className="score-analysis-explanations">
        <strong>Explications</strong>
        <ul>{reasons.map((reason, index) => <li key={`${index}-${reason}`}>{reason}</li>)}</ul>
      </div>
      <p className="score-analysis-advice"><strong>Conseil :</strong> {entrepreneurView
        ? 'Deux livraisons à temps et un score de 80 ouvrent le passage à 2 lots.'
        : analysis.advice}</p>
      <p className="score-analysis-notice">{analysis.modelNotice}</p>
    </section>
  );
}

function ReviewPage({
  proofs,
  bayaOrders,
  error,
  dossierError,
  notes,
  onNoteChange,
  onDownload,
  onDecision,
  onReanalyze,
  reanalyzingProofId,
  onApproveDossier,
  onRetry,
}) {
  return (
    <>
      <section className="welcome-row inner-welcome">
        <div><div className="eyebrow">ESPACE FINANCEUR</div><h1>Dossiers et preuves</h1><p className="page-subtitle">Approuvez les dossiers avant tout décaissement, puis examinez les preuves de production.</p></div>
      </section>
      {dossierError && <p className="form-error" role="alert">Impossible de charger les dossiers Baya : {dossierError}</p>}
      {bayaOrders.length > 0 && <section className="review-baya-orders" aria-label="Dossiers Baya">
        <h2>Dossiers de financement Baya</h2>
        {bayaOrders.map((order) => (
          <article className="panel review-baya-card" key={order.reference}>
            <div className="review-card-header">
              <div><div className="eyebrow">DOSSIER · {order.reference}</div><h3>{order.title}</h3></div>
              <span className="pill pill-progress"><i /> {order.status === 'completed' ? 'Terminée' : order.financeApproved ? 'Approuvé' : 'À approuver'}</span>
            </div>
            <div className="review-baya-conditions">
              <span className={order.offerAccepted ? 'condition-met' : ''}>Offre Baya {order.offerAccepted ? 'acceptée' : 'en attente'}</span>
              <span className={order.buyerArbounConfirmed ? 'condition-met' : ''}>Arboun {order.buyerArbounConfirmed ? 'bloqué' : 'en attente'}</span>
              <span className={order.financeApproved ? 'condition-met' : ''}>Dossier financeur {order.financeApproved ? 'approuvé' : 'en attente'}</span>
            </div>
            {order.productionLots.length > 0 && <div className="production-lots">
              <strong>Décision par lot</strong>
              {order.productionLots.map((lot) => (
                <div className="production-lot-row" key={lot.lotNumber}>
                  <span>Lot {lot.lotNumber} · {lot.quantity} sacs</span>
                  <span>{lot.status === 'approved'
                    ? lot.decisionType === 'demo_advance'
                      ? 'Approuvé · avance de démonstration'
                      : 'Approuvé'
                    : lot.status === 'pending_review'
                      ? 'En vérification'
                      : lot.status === 'rejected'
                        ? 'Refusé'
                        : 'À venir'}</span>
                </div>
              ))}
            </div>}
            <ScoreAnalysis analysis={order.analysis} audience="finance" />
            <div className="review-baya-exposure">
              <span>Exposition cumulée</span><strong>{money(order.exposure ?? order.fundedExposure)}</strong>
              <small>Versements cumulés matières et lots : 750 → 1 650 → 2 550 → 3 450 → 3 600 DT</small>
              <small className="review-baya-settlement" role="status">{order.receiptConfirmed
                ? `Solde de ${money(order.finalBalancePaidAmount)} versé à Baya ; arboun de ${money(order.arbounReceivedAmount)} reçu du séquestre ; créance de ${money(order.amount - order.deposit)} sur la boutique, échéance à ${order.paymentTermDays} jours ; exposition : ${money(order.exposure)}`
                : order.lastPayment
                  ? `Dernier versement effectué : ${money(order.lastPayment.amount)} ${order.lastPayment.eventType === 'production_lot' ? 'à Baya' : 'au fournisseur'}${order.lastPayment.lotNumber ? ` (lot ${order.lastPayment.lotNumber})` : ''}.`
                  : 'Aucun versement au fournisseur ou à Baya à ce stade.'}</small>
            </div>
            <div className="review-portfolio-grid" aria-label="Portefeuille de suivi du dossier">
              <div><span>Versé au fournisseur</span><strong>{money(order.portfolio?.supplierPaid ?? 0)}</strong></div>
              <div><span>Versé à l’artisane</span><strong>{money(order.portfolio?.artisanPaid ?? 0)}</strong></div>
              <div><span>Arboun en séquestre</span><strong>{money(order.portfolio?.arbounInEscrow ?? 0)}</strong></div>
              <div><span>Exposition courante</span><strong>{money(order.portfolio?.exposure ?? order.exposure ?? 0)}</strong></div>
              <div><span>Créance sur la boutique</span><strong>{money(order.portfolio?.shopReceivable ?? 0)}</strong></div>
            </div>
            <div className="review-baya-actions">
              <span>{order.materialsReleased
                ? 'Les trois conditions sont réunies ; le fournisseur a reçu 750 DT pour le lot 1.'
                : 'Cette approbation seule ne déclenche aucun versement.'}</span>
              <button
                className="button button-primary"
                disabled={order.financeApproved || order.status === 'completed'}
                onClick={() => onApproveDossier(order.reference)}
              >
                {order.financeApproved ? 'Dossier approuvé' : 'Approuver le dossier'}
              </button>
            </div>
          </article>
        ))}
      </section>}
      {error ? (
        <section className="empty-state panel">
          <div className="empty-symbol">!</div><h1>Impossible de charger la file de revue</h1><p>{error}</p>
          <button className="button button-outline" onClick={onRetry}>Réessayer <span>↻</span></button>
        </section>
      ) : proofs.length === 0 ? (
        <section className="empty-state panel">
          <div className="empty-symbol">✓</div><div className="eyebrow">FILE DE REVUE</div>
          <h1>Aucune preuve en attente</h1><p>Les preuves de production apparaîtront ici après le déblocage des matières.</p>
        </section>
      ) : (
        <section className="review-queue">
          {proofs.map((proof) => (
            <article className="panel review-card" key={proof.id}>
              <div className="review-card-header">
                <div>
                  <div className="eyebrow">RÉF. {proof.order.reference} · {proof.productionLotNumber ? `LOT ${proof.productionLotNumber}/4` : `ÉTAPE ${proof.stage + 1}`}</div>
                  <h2>{proof.productionLotNumber
                    ? `Lot ${proof.productionLotNumber}/4 : ${proof.productionLotQuantity} ${proof.order.itemType.toLowerCase()} attendus`
                    : proof.order.title}</h2>
                </div>
                <span className="pill pill-progress"><i /> À examiner</span>
              </div>
              <div className="review-meta">
                <span>Entrepreneur<strong>{proof.entrepreneurEmail}</strong></span>
                <span>Fournisseur<strong>{proof.order.supplier}</strong></span>
                <span>Articles attendus<strong>{proof.productionLotNumber
                  ? `${proof.productionLotQuantity} ${proof.order.itemType.toLowerCase()}`
                  : `${proof.order.expectedQuantity ?? 'Non précisée'} × ${proof.order.itemType ?? 'Non précisé'}`}</strong></span>
                <span>Montant<strong>{money(proof.order.amount)}</strong></span>
                <span>Arboun déclaré<strong>{money(proof.order.deposit)}</strong></span>
              </div>
              <div className="review-proof-file">
                <span className="proof-symbol">▧</span>
                <div className="proof-copy"><strong>{proof.name}</strong><span>{proof.mimeType} · {(proof.size / 1024).toFixed(0)} Ko · Déposé le {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(proof.uploadedAt))}</span></div>
                <button className="button button-outline" onClick={() => onDownload(proof, proof.order.reference)}>Télécharger la preuve <span>↓</span></button>
              </div>
              {proof.possibleDuplicate && <div className="duplicate-warning" role="alert">Doublon possible : une autre preuve présente la même empreinte SHA-256. Vérifiez le contexte avant de décider.</div>}
              <section className="review-assistance" aria-label="Aide à l’examen">
                <div className="review-assistance-heading">
                  <div><div className="eyebrow">AIDE À LA REVUE · RÈGLES TRANSPARENTES</div><strong>Repères factuels pour l’examen humain</strong></div>
                  <span>{proof.assistance.depositRatio === null ? 'Arboun indisponible' : `${proof.assistance.depositRatio}% d’arboun déclaré`}</span>
                </div>
                <ul>
                  {proof.assistance.signals.map((signal, index) => <li className={`signal-${signal.type}`} key={`${proof.id}-${index}`}><i />{signal.message}</li>)}
                </ul>
                <p>{proof.assistance.method}. {proof.assistance.disclaimer}</p>
              </section>
              <section className="vision-review" aria-label="Aide facultative par analyse d’image">
                <div className="eyebrow">ANALYSE D’IMAGE · SUGGESTION UNIQUEMENT</div>
                {proof.vision?.suggestion ? (
                  <>
                    <strong>{proof.vision.suggestion === 'likely_consistent' ? 'Suggestion : éléments visuels cohérents' : 'Suggestion : examen manuel recommandé'}</strong>
                    {proof.vision.reusedFromCache && <p>Analyse déjà réalisée ; résultat réutilisé depuis le cache SHA-256.</p>}
                    <p>{proof.vision.articleCount} article(s) détecté(s) · {proof.vision.articleType} · confiance {(proof.vision.confidence * 100).toFixed(0)}% · {proof.vision.matchesOrder ? 'correspondance déclarée' : 'non-correspondance déclarée'}</p>
                    <p>{proof.productionLotNumber ? `Le lot en attend ${proof.productionLotQuantity}. ` : ''}{proof.vision.notes}</p>
                  </>
                ) : (
                  <p>{proof.vision?.status === 'unavailable'
                    ? `Analyse indisponible — ${proof.vision.unavailableReason || 'service indisponible'} ; examinez la preuve manuellement.`
                    : 'Aucune analyse externe n’a été demandée ; examinez la preuve manuellement.'}</p>
                )}
                {proof.vision?.status === 'unavailable' && proof.vision.consentGranted && <button
                  className="button button-outline"
                  disabled={reanalyzingProofId === proof.id}
                  onClick={() => onReanalyze(proof)}
                >
                  {reanalyzingProofId === proof.id ? 'Nouvelle tentative…' : 'Relancer l’analyse'}
                </button>}
                <p>Cette indication ne valide ni ne refuse la preuve. Le financeur reste seul décisionnaire.</p>
              </section>
              <label className="review-note-label">Commentaire de revue
                <textarea maxLength="500" rows="2" value={notes[proof.id] ?? ''} onChange={(event) => onNoteChange(proof.id, event.target.value)} placeholder="Requis en cas de refus. Indiquez les éléments à corriger." />
              </label>
              <div className="review-actions">
                <span>En approuvant, vous confirmez la preuve pour cette étape.</span>
                <button className="button button-reject" onClick={() => onDecision(proof, 'rejected')}>Refuser</button>
                <button className="button button-primary" onClick={() => onDecision(proof, 'approved')}>Approuver l’étape <span>→</span></button>
              </div>
            </article>
          ))}
        </section>
      )}
    </>
  );
}

function Overview({ activeOrders, orders, selectedOrder, progress, currentStep, onCreate, onOpenOrders, onOpenPassport, onSelectOrder }) {
  const bankProgress = orders.filter((order) => (
    order.status === 'Terminée' && (order.deliveredOnTime || order.fundingModel === 'baya_demo')
  )).length;
  const isBayaDemo = selectedOrder.fundingModel === 'baya_demo';
  const associatedAmount = isBayaDemo
    ? selectedOrder.fundedExposure
      + (selectedOrder.receiptConfirmed ? 675 : 0)
      + (selectedOrder.status === 'Terminée' ? selectedOrder.financingCost : 0)
    : Math.round(selectedOrder.amount * progress / 100);
  const orderSteps = stepsForOrder(selectedOrder);
  return (
    <>
      <section className="welcome-row">
        <div>
          <div className="eyebrow">{new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()).toLocaleUpperCase('fr-FR')} <span className="eyebrow-line" /></div>
          <h1>Bienvenue <span className="wave">✦</span></h1>
          <p className="page-subtitle">Retrouvez ici vos demandes de financement et leur suivi.</p>
        </div>
        <button className="button button-primary create-button" onClick={onCreate}><span className="plus">＋</span> Nouvelle demande</button>
      </section>

      <section className="stats-grid" aria-label="Résumé de votre activité">
        <article className="stat-card">
          <div className="stat-heading"><span>Montant associé</span><span className="stat-icon mint">↗</span></div>
          <strong>{money(associatedAmount)}</strong>
          <div className="stat-caption"><span className="status-dot" /> Sur une commande de {money(selectedOrder.amount)}</div>
        </article>
        <article className="stat-card">
          <div className="stat-heading"><span>Commandes actives</span><span className="stat-icon lilac">▤</span></div>
          <strong>{activeOrders.length.toString().padStart(2, '0')}</strong>
          <div className="stat-caption">Suivies par étapes</div>
        </article>
        <article className="stat-card">
          <div className="stat-heading"><span>Arboun déclaré</span><span className="stat-icon peach">⌑</span></div>
          <strong>{money(activeOrders.reduce((total, order) => total + order.deposit, 0))}</strong>
          <div className="stat-caption">Déclaré dans les demandes</div>
        </article>
        <article className="stat-card trust-stat">
          <div className="stat-heading"><span>Passeport de fiabilité</span><span className="stat-icon blue">◈</span></div>
          <strong>{bankProgress} <small className="score-out-of">/ 5</small></strong>
          <div className="stat-caption">Commandes vers le crédit bancaire</div>
        </article>
      </section>

      <section className="primary-grid">
        <article className="panel order-panel">
          <div className="panel-header">
            <div><div className="eyebrow">SUIVI DE COMMANDE</div><h2>Votre financement en cours</h2></div>
            <button className="text-button" onClick={onOpenOrders}>Voir tout <span>→</span></button>
          </div>
          <div className="order-overview">
            <div className="order-symbol">✳</div>
            <div className="order-title">
              <strong>{selectedOrder.title}</strong>
              <span>{selectedOrder.supplier} <i /> Réf. {selectedOrder.id}</span>
            </div>
            <span className={`pill ${selectedOrder.status === 'Terminée' ? 'pill-done' : 'pill-progress'}`}><i /> {selectedOrder.status}</span>
          </div>
          {!isBayaDemo && <>
            <div className="order-progress-copy"><span>Avancement du financement</span><strong>{progress}%</strong></div>
            <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
          </>}
          <div className="steps-grid">
            {orderSteps.map((step, index) => {
              const isComplete = isStepComplete(selectedOrder, index);
              const isCurrent = selectedOrder.status !== 'Terminée' && index === currentStep;
              const currentProof = selectedOrder.proof?.stage === selectedOrder.stage
                && (selectedOrder.fundingModel !== 'baya_demo'
                  || selectedOrder.proof.productionLotNumber === selectedOrder.currentLotNumber)
                ? selectedOrder.proof
                : null;
              return (
                <div className={`step ${isComplete ? 'step-complete' : ''} ${isCurrent ? 'step-current' : ''}`} key={step.title}>
                  <span className="step-marker">{isComplete ? '✓' : String(index + 1).padStart(2, '0')}</span>
                  <span className="step-name">{step.title}</span>
                  <span className="step-state">{stepState(selectedOrder, index, currentProof)}</span>
                </div>
              );
            })}
          </div>
          <div className="order-bottom">
            <div><span>Montant total</span><strong>{money(selectedOrder.amount)}</strong></div>
            <div><span>Arboun boutique</span><strong>{money(selectedOrder.deposit)}</strong></div>
            <div><span>Livraison prévue</span><strong>{selectedOrder.date}</strong></div>
            {isBayaDemo && <>
              <div><span>Coût du financement</span><strong>{money(selectedOrder.financingCost)}</strong></div>
              <div><span>Net pour Baya</span><strong>{money(selectedOrder.sellerNetAmount)}</strong></div>
            </>}
            <button className="button button-outline" onClick={onOpenOrders}>Détails de la commande <span>→</span></button>
          </div>
        </article>

        <aside className="panel passport-card">
          <div className="panel-header"><div><div className="eyebrow">VOTRE HISTORIQUE</div><h2>Passeport de fiabilité</h2></div><span className="passport-glyph">◈</span></div>
          <p>Votre passeport se construira à partir d’un historique de commandes vérifié.</p>
          <div className="score-display"><strong>—</strong><span>score non calculé</span><div className="score-ring"><span>◈</span></div></div>
          <div className="score-bar"><span style={{ width: `${orders.length ? 0 : 0}%` }} /></div>
          <div className="score-labels"><span>À construire</span><span>Excellent</span></div>
          <div className="passport-metrics">
            <div><span>Commandes honorées</span><strong>{bankProgress} <small>/ 5</small></strong></div>
            <div><span>Remboursements à temps</span><strong>Non suivi</strong></div>
          </div>
          <button className="text-button passport-link" onClick={onOpenPassport}>Explorer mon passeport <span>→</span></button>
        </aside>
      </section>

      <section className="panel recent-panel">
        <div className="panel-header"><div><div className="eyebrow">VOTRE ACTIVITÉ</div><h2>Commandes récentes</h2></div><button className="text-button" onClick={onOpenOrders}>Toutes les commandes <span>→</span></button></div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>COMMANDE</th><th>FOURNISSEUR</th><th>MONTANT</th><th>STATUT</th><th /></tr></thead>
            <tbody>{activeOrders.slice(0, 3).map((order) => (
              <tr key={order.id}>
                <td><button className="table-order" onClick={() => onSelectOrder(order.id)}><span className="table-icon">✳</span><span><strong>{order.title}</strong><small>{order.id}</small></span></button></td>
                <td>{order.supplier}</td><td className="amount-cell">{money(order.amount)}</td>
                <td><span className="pill pill-progress"><i /> {order.status}</span></td>
                <td><button className="row-arrow" aria-label={`Ouvrir ${order.title}`} onClick={() => onSelectOrder(order.id)}>→</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function OrdersPage({
  orders,
  selectedOrder,
  progress,
  currentStep,
  onCreate,
  onSelect,
  onUpload,
  onDownloadProof,
  onCreateShopLink,
  onCopyShopLink,
  onAcceptBayaOffer,
  shopLink,
  proofError,
  scoreAnalysis,
  scoreAnalysisError,
}) {
  const isBayaDemo = selectedOrder.fundingModel === 'baya_demo';
  const currentLotProof = selectedOrder.proof?.productionLotNumber === selectedOrder.currentLotNumber
    ? selectedOrder.proof
    : null;
  const activeProof = isBayaDemo ? currentLotProof : selectedOrder.proof;
  const awaitingReview = activeProof?.status === 'pending_review';
  const isFinished = selectedOrder.status === 'Terminée';
  const orderSteps = stepsForOrder(selectedOrder);
  return (
    <>
      <section className="welcome-row inner-welcome">
        <div><div className="eyebrow">VOTRE ACTIVITÉ</div><h1>Mes commandes</h1><p className="page-subtitle">Suivez vos financements et les preuves de production.</p></div>
        <button className="button button-primary create-button" onClick={onCreate}><span className="plus">＋</span> Nouvelle demande</button>
      </section>
      <section className="orders-layout">
        <div className="panel orders-list-panel">
          <div className="panel-header"><div><div className="eyebrow">ESPACE ENTREPRENEUR</div><h2>Vos projets <span className="heading-count">{orders.length}</span></h2></div></div>
          {orders.map((order) => (
            <button key={order.id} className={`order-list-item ${selectedOrder.id === order.id ? 'selected' : ''}`} onClick={() => onSelect(order.id)}>
              <span className="table-icon">✳</span>
              <span className="list-item-copy"><strong>{order.title}</strong><small>{order.id} · {order.supplier}</small><span className={`pill ${order.status === 'Terminée' ? 'pill-done' : 'pill-progress'}`}><i /> {order.status}</span></span>
              <span className="list-item-amount">{money(order.amount)}<small>{order.date}</small></span>
            </button>
          ))}
        </div>
        <div className="panel order-detail-panel">
          <div className="panel-header">
            <div><div className="eyebrow">RÉF. {selectedOrder.id}</div><h2>{selectedOrder.title}</h2></div>
            <span className={`pill ${selectedOrder.status === 'Terminée' ? 'pill-done' : 'pill-progress'}`}><i /> {selectedOrder.status}</span>
          </div>
          <div className="detail-meta">
            {isBayaDemo && <span>Boutique<strong>{selectedOrder.buyerName}</strong></span>}
            <span>Fournisseur<strong>{selectedOrder.supplier}</strong></span>
            <span>Type d’article<strong>{selectedOrder.itemType || 'Non précisé'}</strong></span>
            <span>Quantité attendue<strong>{selectedOrder.expectedQuantity ?? 'Non précisée'}</strong></span>
            <span>Livraison prévue<strong>{selectedOrder.date}</strong></span>
            <span>Arboun déclaré<strong>{money(selectedOrder.deposit)}</strong></span>
          </div>
          {isBayaDemo && <div className="baya-financial-summary">
            <span>Commande <strong>{money(selectedOrder.amount)}</strong></span>
            <span>Matières · 4 lots <strong>{money(3000)}</strong></span>
            <span>Coût du financement <strong>{money(selectedOrder.financingCost)}</strong></span>
            <span>Net pour Baya <strong>{money(selectedOrder.sellerNetAmount)}</strong></span>
          </div>}
          {isBayaDemo && <ScoreAnalysis analysis={scoreAnalysis} error={scoreAnalysisError} audience="entrepreneur" />}
          {isBayaDemo && <section className="baya-conditions" aria-label="Conditions avant tout versement">
            <div className="baya-conditions-heading">
              <div><strong>Trois conditions avant tout versement</strong><span>Un arboun bloqué seul ne déclenche aucun décaissement.</span></div>
              <div className="baya-offer-amounts"><span>Coût <strong>{money(selectedOrder.financingCost)}</strong></span><span>Net Baya <strong>{money(selectedOrder.sellerNetAmount)}</strong></span></div>
            </div>
            <div className="baya-condition-list">
              <div><span>1. Baya accepte l’offre</span><strong>{selectedOrder.offerAccepted ? 'Acceptée' : 'En attente'}</strong></div>
              <div><span>2. La boutique bloque l’arboun</span><strong>{selectedOrder.buyerArbounConfirmed ? 'Bloqué' : 'En attente'}</strong></div>
              <div><span>3. Le financeur approuve le dossier</span><strong>{selectedOrder.financeApproved ? 'Approuvé' : 'En attente'}</strong></div>
            </div>
            {!isFinished && <button
              className="button button-primary"
              disabled={selectedOrder.offerAccepted}
              onClick={() => onAcceptBayaOffer(selectedOrder.id)}
            >
              {selectedOrder.offerAccepted ? 'Offre acceptée par Baya' : 'J’accepte l’offre de financement'}
            </button>}
          </section>}
          {!isBayaDemo && <div className="detail-progress"><div className="order-progress-copy"><span>Progression du financement</span><strong>{progress}%</strong></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div></div>}
          <div className="detail-steps">
            {orderSteps.map((step, index) => {
              const isComplete = isStepComplete(selectedOrder, index);
              const isCurrent = selectedOrder.status !== 'Terminée' && index === currentStep;
              return <div key={step.title} className={`detail-step ${isComplete ? 'done' : ''} ${isCurrent ? 'current' : ''}`}>
                <span className="step-marker">{isComplete ? '✓' : String(index + 1).padStart(2, '0')}</span>
                <div className="detail-step-copy"><strong>{step.title}</strong><span>{step.amountLabel}</span>{isCurrent && activeProof?.status === 'pending_review' && <span className="proof-name">▧ {activeProof.name}</span>}</div>
                <span className="detail-step-status">{isComplete ? 'Validée' : isCurrent ? stepState(selectedOrder, index, activeProof) : 'À venir'}</span>
              </div>;
            })}
          </div>
          {isBayaDemo && selectedOrder.productionLots.length > 0 && <div className="production-lots">
            <strong>Production en quatre lots</strong>
            {selectedOrder.productionLots.map((lot) => (
              <div className="production-lot-row" key={lot.lotNumber}>
                <span>Lot {lot.lotNumber} · {lot.quantity} sacs · {money(lot.payoutAmount)} à Baya</span>
                <span>{lot.status === 'approved'
                  ? lot.decisionType === 'demo_advance'
                    ? 'Approuvé · avance de démonstration'
                    : 'Approuvé · 150 DT versés'
                  : lot.status === 'pending_review'
                    ? 'À vérifier'
                    : lot.status === 'rejected'
                      ? 'Photo refusée · à renvoyer'
                      : selectedOrder.currentLotNumber === lot.lotNumber
                        ? 'Photo attendue'
                        : 'À venir'}</span>
                <small>{lot.materialsReleased ? '750 DT de matières versés au fournisseur' : 'Matières en attente'}</small>
              </div>
            ))}
          </div>}
          {isBayaDemo && <div className="shop-link-panel">
            <div><strong>Lien de confirmation boutique</strong><span>La boutique peut confirmer l’arboun puis la réception sans compte.</span></div>
            <button className="button button-outline" onClick={() => onCreateShopLink(selectedOrder.id)}>Créer un lien</button>
            {shopLink && <div className="shop-link-copy">
              <input aria-label="Lien public de la boutique" readOnly value={shopLink} onFocus={(event) => event.target.select()} />
              <button className="button button-outline" onClick={onCopyShopLink}>Copier</button>
            </div>}
          </div>}
          {isBayaDemo && !isFinished && selectedOrder.stage === 0 && <div className="proof-box">
            <div className="proof-symbol">◷</div>
            <div className="proof-copy"><strong>Financement en attente des trois conditions</strong><span>Les 750 DT du lot 1 seront versés au fournisseur uniquement après acceptation de Baya, blocage de l’arboun et approbation du financeur.</span></div>
          </div>}
          {isBayaDemo && !isFinished && selectedOrder.stage === 2 && <div className="proof-box">
            <div className="proof-symbol">◷</div>
            <div className="proof-copy"><strong>En attente de la réception boutique</strong><span>La confirmation sur le lien public débloquera le solde simulé de 675 DT.</span></div>
          </div>}
          {!isFinished && (!isBayaDemo || selectedOrder.stage === 1) && (
            <div className="proof-box">
              {awaitingReview ? <>
                <div className="proof-symbol">◷</div>
                <div className="proof-copy"><strong>{isBayaDemo ? `Photo du lot ${selectedOrder.currentLotNumber}/4 — en attente de vérification` : 'Preuve enregistrée — en attente de vérification'}</strong><span>{activeProof.name} · Une personne habilitée devra examiner ce document.</span></div>
                <button className="button button-outline" onClick={() => onDownloadProof(activeProof)}>Télécharger <span>↓</span></button>
                {!isBayaDemo && <button className="button button-outline" onClick={onUpload}>Ajouter une photo <span>↑</span></button>}
                {proofError && <p className="form-error" role="alert">{proofError}</p>}
                <p className="demo-disclaimer">Une personne financeuse doit examiner la preuve avant de débloquer l’étape suivante.</p>
              </> : activeProof?.status === 'rejected' ? <>
                <div className="proof-symbol proof-rejected">!</div>
                <div className="proof-copy"><strong>{isBayaDemo ? `Photo du lot ${selectedOrder.currentLotNumber}/4 refusée` : 'Preuve refusée'}</strong><span>{activeProof?.note || 'Ajoutez une nouvelle photo pour cette étape.'}</span></div>
                <button className="button button-primary" onClick={onUpload}>{isBayaDemo ? 'Renvoyer la photo du lot' : 'Envoyer une nouvelle preuve'} <span>↑</span></button>
                {proofError && <p className="form-error" role="alert">{proofError}</p>}
              </> : <>
                <div className="proof-symbol">▧</div>
                <div className="proof-copy"><strong>{isBayaDemo ? `Documenter le lot ${selectedOrder.currentLotNumber}/4` : selectedOrder.status === 'À étudier' ? 'Joindre un justificatif' : 'Documenter une étape'}</strong><span>{isBayaDemo ? `Une photo pour les 25 sacs du lot, avant le versement simulé de ${money(150)}.` : selectedOrder.status === 'À étudier' ? 'Ajoutez une photo pour compléter votre dossier en attente d’étude.' : 'Ajoutez une photo de votre lot pour documenter l’avancement.'}</span></div>
                <button className="button button-primary" onClick={onUpload}>{isBayaDemo ? 'Ajouter la photo du lot' : 'Ajouter une preuve'} <span>↑</span></button>
                {proofError && <p className="form-error" role="alert">{proofError}</p>}
              </>}
            </div>
          )}
          {isFinished && <div className="finished-banner"><span>✓</span><div><strong>Commande terminée</strong><p>Les étapes de cette commande ont été validées.</p></div></div>}
          <p className="demo-disclaimer detail-disclaimer">Les photos sont enregistrées sur le serveur de démonstration. Les décisions de revue sont journalisées. Tous les paiements affichés sont simulés ; aucun transfert d’argent réel n’est effectué.</p>
        </div>
      </section>
    </>
  );
}

function PassportPage({ orders, onCreate, onShare }) {
  const completedOrders = orders.filter((order) => order.status === 'Terminée');
  const completed = completedOrders.length;
  const deliveredOnTimeCount = completedOrders.filter((order) => order.deliveredOnTime).length;
  const bankEligibleOrders = orders.filter((order) => (
    order.status === 'Terminée'
    && (order.deliveredOnTime || order.id === 'ARB-BAYA-001')
  ));
  const bankProgress = Math.min(bankEligibleOrders.length, 5);
  const depositsDeclared = orders.filter((order) => order.deposit > 0).length;
  return (
    <>
      <section className="welcome-row inner-welcome">
        <div><div className="eyebrow">CONFIANCE QUI GRANDIT</div><h1>Mon passeport</h1><p className="page-subtitle">Un historique de confiance, construit commande après commande.</p></div>
        <button className="button button-primary create-button" onClick={onCreate}><span className="plus">＋</span> Nouvelle demande</button>
      </section>
      <section className="passport-layout">
        <article className="panel passport-summary">
          <div className="passport-summary-head"><div className="passport-large-glyph">◈</div><div><div className="eyebrow">PASSEPORT ARBOUN</div><h2>Mon activité</h2><p>Historique enregistré sur votre compte</p></div></div>
          <div className="passport-score-row"><div><span>Commandes vers le crédit bancaire</span><strong>{bankProgress}<small> / 5</small></strong><span className="score-trend">{bankProgress} / 5 commandes vers le crédit bancaire</span></div><div className="score-ring large"><span>{bankProgress}<br />/ 5</span></div></div>
          <div className="score-bar"><span style={{ width: `${bankProgress / 5 * 100}%` }} /></div>
          <div className="passport-metrics passport-metrics-large"><div><span>Commandes honorées :</span><strong>{completed}</strong></div><div><span>Livraisons à temps :</span><strong>{deliveredOnTimeCount} <small>/ {completed}</small></strong></div><div><span>Arbouns déclarés</span><strong>{depositsDeclared}</strong></div></div>
          <button className="button button-outline passport-share" onClick={onShare}>Partager avec une banque <span>↗</span></button>
        </article>
        <article className="panel passport-explainer">
          <div className="eyebrow">COMMENT ÇA MARCHE</div><h2>Votre expérience compte</h2>
          <ul className="passport-rules">
            <li>Chaque commande livrée et réglée ajoute une ligne à votre passeport.</li>
            <li>À 5 commandes honorées, vous pouvez partager votre dossier avec une banque.</li>
            <li>Vous décidez avec qui le partager.</li>
          </ul>
          <p className="passport-prototype-note">Prototype : données de démonstration.</p>
        </article>
      </section>
      <section className="panel passport-history">
        <div className="panel-header"><div><div className="eyebrow">VOTRE PARCOURS</div><h2>Historique des commandes</h2></div></div>
        {orders.map((order) => <div className="history-row" key={order.id}><span className={`history-check ${order.status === 'Terminée' ? 'complete' : ''}`}>{order.status === 'Terminée' ? '✓' : '◷'}</span><div><strong>{order.title}</strong><small>{order.id} · {order.supplier}{order.deliveredAt ? ` · livrée le ${order.deliveredAt}` : ''}</small></div><span className={`pill ${order.status === 'Terminée' ? 'pill-done' : 'pill-progress'}`}><i /> {order.deliveredOnTime ? 'Livrée à temps' : order.status}</span></div>)}
      </section>
    </>
  );
}

function WalletPage({ portfolio, loading, error, onRetry }) {
  const totals = portfolio?.totals ?? {};
  const cards = [
    ['Reçu par moi', totals.receivedByMe],
    ['Payé à mon fournisseur', totals.paidToSupplier],
    ['Arboun bloqué en séquestre', totals.arbounInEscrow],
    ['Solde à venir', totals.upcomingBalance],
  ];

  return (
    <>
      <section className="welcome-row inner-welcome">
        <div><div className="eyebrow">SUIVI DES PAIEMENTS</div><h1>Mon portefeuille</h1><p className="page-subtitle">Un suivi en lecture seule des paiements simulés et de l’état de vos dossiers.</p></div>
      </section>
      {error && <div className="wallet-load-error" role="alert">
        <p>Impossible de charger le portefeuille : {error}</p>
        <button className="button button-outline" onClick={onRetry}>Réessayer</button>
      </div>}
      {loading && <p className="wallet-loading" role="status">Chargement du portefeuille…</p>}
      {portfolio && <>
        <section className="wallet-totals" aria-label="Totaux du portefeuille">
          {cards.map(([label, amount]) => <article className="panel wallet-total" key={label}>
            <span>{label}</span><strong>{money(amount ?? 0)}</strong>
          </article>)}
        </section>
        <section className="panel wallet-history">
          <div className="panel-header"><div><div className="eyebrow">JOURNAL SIMULÉ</div><h2>Opérations</h2></div></div>
          {portfolio.operations.length === 0
            ? <p className="wallet-empty">Aucune opération simulée pour le moment.</p>
            : <div className="wallet-table-wrap"><table className="wallet-table">
              <thead><tr><th>Date</th><th>Libellé</th><th>Montant</th><th>Statut</th></tr></thead>
              <tbody>{portfolio.operations.map((operation) => (
                <tr key={operation.id}>
                  <td>{operation.date
                    ? new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })
                      .format(new Date(operation.date))
                    : 'À venir'}</td>
                  <td><strong>{operation.label}</strong><small>{operation.orderTitle} · {operation.orderReference}</small><small className="wallet-partner">{operation.partnerLabel}</small></td>
                  <td>{money(operation.amount)}</td>
                  <td><span className="wallet-operation-status">{operation.status}</span><small>{operation.simulatedLabel}</small></td>
                </tr>
              ))}</tbody>
            </table></div>}
        </section>
      </>}
      {!loading && !error && !portfolio && <p className="wallet-empty">Le portefeuille est indisponible.</p>}
      <p className="wallet-disclaimer">Lecture seule · aucune opération réelle · les montants proviennent du journal des paiements simulés et de l’état du dossier, jamais de l’analyse.</p>
    </>
  );
}

export default App;
