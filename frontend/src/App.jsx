import { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import './App.css';
import AssistantPage from './AssistantPage';
import DisputesPage from './DisputesPage';
import AgriSimulationPage from './AgriSimulationPage';
import { AdminAuditPage, AdminUsersPage } from './AdminPage';

const steps = [
  { title: 'Achat des matières', short: 'Matières', share: 40 },
  { title: 'Production du lot', short: 'Production', share: 35 },
  { title: 'Livraison & solde', short: 'Livraison', share: 25 },
];

const numeric = (value) => Number.parseFloat(value ?? 0) || 0;
const money = (amount) =>
  `${new Intl.NumberFormat('fr-FR').format(numeric(amount))} DT`;
const hasOffer = (order) => Boolean(order?.offer);
const offerLotCount = (order) => Number(order?.offer?.nb_lots ?? order?.productionLots?.length ?? 0);

const passportMetrics = (orders) => {
  const completedOrders = orders.filter((order) => order.status === 'Terminée');
  const deliveredOrders = completedOrders.filter((order) => order.deliveredAt);
  return {
    completedOrders,
    completedCount: completedOrders.length,
    deliveredCount: deliveredOrders.length,
    onTimeCount: deliveredOrders.filter((order) => order.deliveryDelayDays === 0).length,
    lateCount: deliveredOrders.filter((order) => order.deliveryDelayDays > 0).length,
    missingDeliveryDateCount: completedOrders.length - deliveredOrders.length,
    // Litiges : suivis seulement si l'API les fournit pour chaque commande (migration 015).
    disputesTracked: orders.length > 0 && orders.every((order) => order.disputes),
    disputeCount: orders.reduce((sum, order) => sum + (order.disputes?.total ?? 0), 0),
    openDisputeCount: orders.reduce((sum, order) => sum + (order.disputes?.open ?? 0), 0),
  };
};

const disputeSummary = (metrics) => (metrics.disputesTracked
  ? `${metrics.disputeCount}${metrics.openDisputeCount ? ` (${metrics.openDisputeCount} ouvert${metrics.openDisputeCount > 1 ? 's' : ''})` : ''}`
  : 'Non suivis');

const notificationReadKey = (userId) => `arboun-notifications-read:${userId || 'anonyme'}`;

const formatPassportDate = (value) => {
  if (!value) return 'Non renseignée';
  const date = String(value).slice(0, 10);
  return new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })
    .format(new Date(`${date}T12:00:00`));
};

const proofStatusLabel = (status) => ({
  approved: 'validée par le financeur',
  rejected: 'refusée',
  pending_review: 'en attente de revue',
}[status] || 'statut indisponible');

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
  materialsCost: '',
  orderDate: '',
  paymentTermDays: '',
  deliveryDate: '',
};

const stepsForOrder = (order) => hasOffer(order)
  ? [
    {
      title: 'Matières',
      amountLabel: `${money(order.materialsReleasedAmount ?? 0).replace(/ DT$/, '')} / ${money(order.offer?.cout_matieres ?? 0)} versés au fournisseur`,
    },
    { title: 'Production des lots', amountLabel: `${offerLotCount(order)} lots · montants selon l’offre acceptée` },
    { title: 'Livraison et solde', amountLabel: `${money(order.offer?.solde ?? 0)} après réception confirmée` },
  ]
  : steps.map((step) => ({
    ...step,
    amountLabel: `${step.share}% du financement · ${money(Math.round(numeric(order.amount) * step.share / 100))}`,
  }));

const isStepComplete = (order, index) => {
  if (hasOffer(order)) {
    if (order.offer?.eligible !== true) return false;
    return index === 0
      ? numeric(order.materialsReleasedAmount ?? 0) >= numeric(order.offer?.cout_matieres)
      : index === 1
        ? order.approvedLotCount === offerLotCount(order)
        : order.receiptConfirmed;
  }
  return order.status === 'Terminée' || index < order.stage;
};

const stepState = (order, index, proof) => {
  if (hasOffer(order)) {
    if (order.offer?.eligible !== true) return 'Offre non éligible';
    if (index === 0) {
      return `${money(order.materialsReleasedAmount ?? 0).replace(/ DT$/, '')} / ${money(order.offer?.cout_matieres ?? 0)} versés au fournisseur`;
    }
    if (index === 1) {
      const count = offerLotCount(order);
      if (order.approvedLotCount === count) return `${count} lots approuvés`;
      const currentLot = order.currentLotNumber || order.approvedLotCount + 1;
      if (proof?.productionLotNumber === currentLot && proof.status === 'pending_review') return `Lot ${currentLot}/${count} · à vérifier`;
      if (proof?.productionLotNumber === currentLot && proof.status === 'rejected') return `Lot ${currentLot}/${count} · preuve refusée`;
      return `Lot ${currentLot}/${count} · preuve attendue`;
    }
    return order.receiptConfirmed
      ? `Solde de ${money(order.offer?.solde ?? 0)} versé`
      : order.approvedLotCount === offerLotCount(order)
        ? 'En attente de la réception boutique'
        : `Après validation des ${offerLotCount(order)} lots`;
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
  const supplierDeliveryMatch = window.location.pathname.match(/^\/supplier-delivery\/([A-Za-z0-9_-]+)\/?$/);
  if (match) return <PublicShopPage token={match[1]} />;
  if (supplierDeliveryMatch) return <PublicSupplierDeliveryPage token={supplierDeliveryMatch[1]} />;
  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [activePage, setActivePage] = useState('overview');
  const [token, setToken] = useState(() => sessionStorage.getItem('arboun-token') || '');
  const [user, setUser] = useState(null);
  const [orders, setOrders] = useState([]);
  const [walletData, setWalletData] = useState(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState('');
  const [transactions, setTransactions] = useState([]);
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [transactionsError, setTransactionsError] = useState('');
  const [receiptOperation, setReceiptOperation] = useState(null);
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
  const [orderDocumentProofToken, setOrderDocumentProofToken] = useState('');
  const [orderDraft, setOrderDraft] = useState(emptyOrderDraft);
  const [isProofConsentOpen, setIsProofConsentOpen] = useState(false);
  const [proofVisionConsent, setProofVisionConsent] = useState(false);
  const [notice, setNotice] = useState('');
  const [notifications, setNotifications] = useState([]);
  // Notifications expliquées (GET /api/notifications → explained) ; l'état « lu » est gardé dans le navigateur.
  const [readNotificationIds, setReadNotificationIds] = useState(() => new Set());
  const notificationUnreadCount = notifications.filter((item) => !readNotificationIds.has(item.id)).length;
  const [notificationError, setNotificationError] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [proofError, setProofError] = useState('');
  const [shopLink, setShopLink] = useState(null);
  const [supplierQr, setSupplierQr] = useState(null);
  const fileInput = useRef(null);
  const orderDocumentInput = useRef(null);
  const notificationMenuRef = useRef(null);

  useEffect(() => {
    if (!user?.id) return;
    try {
      setReadNotificationIds(new Set(JSON.parse(localStorage.getItem(notificationReadKey(user.id)) || '[]')));
    } catch (_error) {
      setReadNotificationIds(new Set());
    }
  }, [user?.id]);
  const selectedOrder = orders.find((order) => order.id === selectedOrderId) ?? orders[0] ?? null;
  const currentStep = selectedOrder ? Math.min(selectedOrder.stage, steps.length - 1) : 0;
  const progress = !selectedOrder
    ? 0
    : selectedOrder.status === 'Terminée'
    ? 100
    : hasOffer(selectedOrder)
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
        } else if (account.role === 'admin') {
          setActivePage('admin-users');
          setReviewProofs([]);
          setReviewBayaOrders([]);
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
    if (!token) {
      setNotifications([]);
      setNotificationError('');
      setNotificationsOpen(false);
      return undefined;
    }

    let cancelled = false;
    let requestInFlight = false;
    const refreshNotifications = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const result = await apiRequest('/api/notifications', { token });
        if (!cancelled) {
          setNotifications(result.explained ?? []);
          setNotificationError('');
        }
      } catch (error) {
        if (!cancelled) setNotificationError(error.message);
      } finally {
        requestInFlight = false;
      }
    };

    refreshNotifications();
    const intervalId = window.setInterval(refreshNotifications, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [token]);

  useEffect(() => {
    if (!notificationsOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!notificationMenuRef.current?.contains(event.target)) setNotificationsOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [notificationsOpen]);

  useEffect(() => {
    const bayaOrders = orders.filter((order) => hasOffer(order));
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

  useEffect(() => {
    if (!token || activePage !== 'history') return undefined;
    let cancelled = false;
    setTransactionsLoading(true);
    setTransactionsError('');
    apiRequest('/api/transactions', { token })
      .then(({ transactions: loadedTransactions }) => {
        if (!cancelled) setTransactions(loadedTransactions);
      })
      .catch((error) => {
        if (!cancelled) {
          setTransactions([]);
          setTransactionsError(error.message);
        }
      })
      .finally(() => {
        if (!cancelled) setTransactionsLoading(false);
      });
    return () => { cancelled = true; };
  }, [activePage, loadAttempt, token]);

  function showNotice(message) {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 3500);
  }

  function rememberReadNotifications(ids) {
    setReadNotificationIds((current) => {
      const next = new Set([...current, ...ids]);
      try {
        localStorage.setItem(notificationReadKey(user?.id), JSON.stringify([...next].slice(-500)));
      } catch (_error) { /* état « lu » non mémorisé : sans conséquence */ }
      return next;
    });
  }

  function openNotification(notification) {
    rememberReadNotifications([notification.id]);
    if (notification.orderReference) {
      const order = orders.find((item) => item.id === notification.orderReference);
      if (order) setSelectedOrderId(order.id);
    }
    setActivePage(notification.destination);
    setNotificationsOpen(false);
  }

  function markAllNotificationsRead() {
    rememberReadNotifications(notifications.map((item) => item.id));
  }


  function openRequest() {
    setFormError('');
    setOrderDocumentError('');
    setOrderDocumentReadComplete(false);
    setOrderDocumentProofToken('');
    setOrderDraft(emptyOrderDraft);
    setIsRequestOpen(true);
  }

  function updateOrderDraft(event) {
    const { name, value } = event.target;
    setOrderDraft((current) => ({ ...current, [name]: value }));
  }

  function signOut() {
    sessionStorage.removeItem('arboun-token');
    sessionStorage.removeItem('arboun-assistant-history');
    setToken('');
    setOrders([]);
    setTransactions([]);
    setReceiptOperation(null);
    setReviewProofs([]);
    setReviewBayaOrders([]);
    setOrderDocumentProofToken('');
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
          materialsCost: orderDraft.materialsCost === '' ? undefined : Number(orderDraft.materialsCost),
          orderDate: orderDraft.orderDate,
          paymentTermDays: orderDraft.paymentTermDays === '' ? null : Number(orderDraft.paymentTermDays),
          deliveryDate: orderDraft.deliveryDate,
          documentProofToken: orderDocumentProofToken || undefined,
        }),
      });
      const mappedOrder = toUiOrder(order);
      setOrders((existing) => [mappedOrder, ...existing]);
      setSelectedOrderId(mappedOrder.id);
      setActivePage('orders');
      setIsRequestOpen(false);
      showNotice('Votre demande a été enregistrée.');
      setOrderDraft(emptyOrderDraft);
      setOrderDocumentProofToken('');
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
    setOrderDocumentProofToken('');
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
      const { document: extracted, documentProofToken } = await apiRequest('/api/order-documents/analyze', {
        token,
        method: 'POST',
        body,
      });
      setOrderDocumentProofToken(documentProofToken);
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
    const activeLot = selectedOrder?.productionLots.find(
      (lot) => lot.lotNumber === selectedOrder.currentLotNumber,
    );
    const hasApprovedMidLotProof = selectedOrder?.proof?.proofType === 'mid_lot'
      && selectedOrder.proof.status === 'approved'
      && selectedOrder.proof.productionLotNumber === selectedOrder.currentLotNumber;
    formData.append(
      'proofType',
      hasOffer(selectedOrder) && numeric(activeLot?.materialsAtMidLot) > 0 && !hasApprovedMidLotProof
        ? 'mid_lot'
        : 'end',
    );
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
    try {
      const { token: shopToken, purpose, expiresAt } = await apiRequest(
        `/api/orders/${encodeURIComponent(reference)}/shop-link`,
        { token, method: 'POST' },
      );
      setShopLink({
        url: `${window.location.origin}/shop/${shopToken}`,
        purpose,
        expiresAt,
      });
      showNotice(`Lien ${purpose === 'arboun' ? 'd’arboun' : 'de réception'} créé. Il expire dans 24 heures.`);
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function revokeShopLinks(reference) {
    try {
      const { revokedCount } = await apiRequest(
        `/api/orders/${encodeURIComponent(reference)}/shop-link/revoke`,
        { token, method: 'POST' },
      );
      setShopLink(null);
      showNotice(revokedCount ? 'Les liens boutique actifs ont été révoqués.' : 'Aucun lien boutique actif à révoquer.');
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function copyShopLink() {
    try {
      await navigator.clipboard.writeText(shopLink.url);
      showNotice('Lien boutique copié.');
    } catch (_error) {
      showNotice('La copie automatique est indisponible. Sélectionnez le lien affiché pour le copier.');
    }
  }

  async function createSupplierDeliveryQr(reference, lotNumber) {
    try {
      const { token: qrToken, expiresAt, amount } = await apiRequest(
        `/api/orders/${encodeURIComponent(reference)}/lots/${lotNumber}/delivery-qr`,
        { token, method: 'POST' },
      );
      setSupplierQr({
        reference,
        lotNumber,
        amount,
        expiresAt,
        url: `${window.location.origin}/supplier-delivery/${qrToken}`,
      });
      showNotice(`QR du lot ${lotNumber} créé. Il expire dans 24 heures.`);
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function revokeSupplierDeliveryQr(reference, lotNumber) {
    try {
      const { revokedCount } = await apiRequest(
        `/api/orders/${encodeURIComponent(reference)}/lots/${lotNumber}/delivery-qr/revoke`,
        { token, method: 'POST' },
      );
      if (supplierQr?.reference === reference && supplierQr.lotNumber === lotNumber) {
        setSupplierQr(null);
      }
      showNotice(revokedCount ? `QR du lot ${lotNumber} révoqué.` : 'Aucun QR actif à révoquer.');
    } catch (error) {
      showNotice(error.message);
    }
  }

  async function copySupplierDeliveryQr() {
    try {
      await navigator.clipboard.writeText(supplierQr.url);
      showNotice('Lien QR fournisseur copié.');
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
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setActivePage(user?.role === 'finance' ? 'review' : user?.role === 'admin' ? 'admin-users' : 'overview'); }}>
          <span className="brand-mark">a</span>
          <span>arboun<span className="brand-period">.</span></span>
        </a>
        <div className="workspace-label">{user?.role === 'finance' ? 'ESPACE FINANCEUR' : user?.role === 'admin' ? 'ADMINISTRATION' : 'ESPACE ENTREPRENEUR'}</div>
        <nav className="main-nav" aria-label="Navigation principale">
          {user?.role === 'finance' ? <>
            <button className={activePage === 'review' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('review')}>
              <span className="nav-icon">✓</span> Revue des preuves
              <span className="nav-count">{reviewProofs.length}</span>
            </button>
            <button className={activePage === 'disputes' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('disputes')}>
              <span className="nav-icon">⚑</span> Litiges
            </button>
            <button className={activePage === 'agri' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('agri')}>
              <span className="nav-icon">☂</span> Simulation agricole
            </button>
            <button className={activePage === 'history' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('history')}>
              <span className="nav-icon">◷</span> Historique
            </button>
            <button className={activePage === 'assistant' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('assistant')}>
              <span className="nav-icon">✦</span> Assistant IA
            </button>
          </> : user?.role === 'admin' ? <>
            <button className={activePage === 'admin-users' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('admin-users')}>
              <span className="nav-icon">☺</span> Utilisateurs
            </button>
            <button className={activePage === 'admin-audit' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('admin-audit')}>
              <span className="nav-icon">≡</span> Journal d’audit
            </button>
            <button className={activePage === 'disputes' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('disputes')}>
              <span className="nav-icon">⚑</span> Litiges
            </button>
            <button className={activePage === 'assistant' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('assistant')}>
              <span className="nav-icon">✦</span> Assistant IA
            </button>
          </> : <>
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
            <button className={activePage === 'disputes' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('disputes')}>
              <span className="nav-icon">⚑</span> Litiges
            </button>
            <button className={activePage === 'agri' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('agri')}>
              <span className="nav-icon">☂</span> Simulation agricole
            </button>
            <button className={activePage === 'history' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('history')}>
              <span className="nav-icon">◷</span> Historique
            </button>
            <button className={activePage === 'assistant' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('assistant')}>
              <span className="nav-icon">✦</span> Assistant IA
            </button>
          </>}
        </nav>
        <div className="sidebar-help">
          <div className="help-symbol">?</div>
          <strong>Besoin d’aide ?</strong>
          <p>Posez vos questions en français, arabe ou derja.</p>
          <button onClick={() => setActivePage('assistant')}>Ouvrir l’assistant <span>→</span></button>
        </div>
        <div className="profile-switch">
          <div className="avatar">BD</div>
          <div className="profile-copy"><strong>{user?.role === 'finance' ? 'Financeur' : user?.role === 'admin' ? 'Administrateur' : 'Mon compte'}</strong><span>{user?.email}</span></div>
          <button className="profile-menu" onClick={signOut} aria-label="Se déconnecter">↪</button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">{user?.role === 'finance' ? 'Espace financeur' : user?.role === 'admin' ? 'Administration' : 'Espace entrepreneur'} <span>/</span> {pageTitle(activePage)}</div>
          <div className="topbar-actions">
            <span className="demo-label"><i /> Données synchronisées</span>
            <div className="notification-menu-wrap" ref={notificationMenuRef}>
              <button
                className="notification-button"
                type="button"
                aria-label={`Notifications${notificationUnreadCount ? `, ${notificationUnreadCount} non lues` : ''}`}
                aria-expanded={notificationsOpen}
                aria-controls="notification-panel"
                onClick={() => {
                  const opening = !notificationsOpen;
                  setNotificationsOpen(opening);
                  if (opening) {
                    apiRequest('/api/notifications', { token })
                      .then((result) => {
                        setNotifications(result.explained ?? []);
                        setNotificationError('');
                      })
                      .catch((error) => setNotificationError(error.message));
                  }
                }}
              >
                ♧
                {notificationUnreadCount > 0 && (
                  <span className="notification-count">
                    {notificationUnreadCount > 99 ? '99+' : notificationUnreadCount}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <section className="notification-panel" id="notification-panel" aria-label="Notifications">
                  <div className="notification-panel-header">
                    <strong>Notifications</strong>
                    <button
                      type="button"
                      disabled={notificationUnreadCount === 0}
                      onClick={markAllNotificationsRead}
                    >
                      Tout marquer comme lu
                    </button>
                  </div>
                  {notificationError && <p className="notification-error" role="alert">{notificationError}</p>}
                  <div className="notification-list">
                    {notifications.length === 0 && !notificationError ? (
                      <p className="notification-empty">Aucune notification pour le moment.</p>
                    ) : notifications.map((notification) => (
                      <button
                        key={notification.id}
                        type="button"
                        className={`notification-item${readNotificationIds.has(notification.id) ? '' : ' unread'}`}
                        onClick={() => openNotification(notification)}
                      >
                        <span className="notification-item-dot" aria-hidden="true" />
                        <span className="notification-item-content">
                          <strong>
                            {notification.title}
                            {notification.amount != null && <em className="notification-amount">{money(notification.amount)}</em>}
                          </strong>
                          <span>{notification.reason}</span>
                          <time dateTime={notification.createdAt}>
                            {new Date(notification.createdAt).toLocaleString('fr-FR')}
                          </time>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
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
              onSelectOrder={(id) => { setSelectedOrderId(id); setShopLink(null); setSupplierQr(null); setActivePage('orders'); }}
            /> : <EmptyOrders error={dataError} onRetry={() => setLoadAttempt((attempt) => attempt + 1)} onCreate={openRequest} />
          )}
          {activePage === 'orders' && (
            selectedOrder ? <OrdersPage
              orders={orders}
              selectedOrder={selectedOrder}
              progress={progress}
              currentStep={currentStep}
              onCreate={openRequest}
              onSelect={(id) => { setSelectedOrderId(id); setShopLink(null); setSupplierQr(null); }}
              onUpload={openProofUpload}
              onDownloadProof={downloadProof}
              onCreateShopLink={createShopLink}
              onRevokeShopLinks={revokeShopLinks}
              onCopyShopLink={copyShopLink}
              onCreateSupplierQr={createSupplierDeliveryQr}
              onRevokeSupplierQr={revokeSupplierDeliveryQr}
              onCopySupplierQr={copySupplierDeliveryQr}
              shopLink={shopLink}
              supplierQr={supplierQr}
              proofError={proofError}
              onAcceptBayaOffer={acceptBayaOffer}
              scoreAnalysis={scoreAnalyses[selectedOrder.id]}
              scoreAnalysisError={scoreAnalysisErrors[selectedOrder.id]}
            /> : <EmptyOrders error={dataError} onRetry={() => setLoadAttempt((attempt) => attempt + 1)} onCreate={openRequest} />
          )}
          {activePage === 'passport' && <PassportPage
            orders={orders}
            onCreate={openRequest}
            onPrint={() => window.print()}
            onDownloadProof={downloadProof}
          />}
          {user?.role === 'entrepreneur' && activePage === 'wallet' && (
            <WalletPage
              portfolio={walletData}
              loading={walletLoading}
              error={walletError}
              onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
              onOpenHistory={() => setActivePage('history')}
            />
          )}
          {activePage === 'assistant' && <AssistantPage token={token} role={user?.role} />}
          {activePage === 'disputes' && (
            <DisputesPage
              token={token}
              role={user?.role}
              orders={orders}
              onChanged={() => {
                // Rafraîchit le passeport sans quitter la page.
                if (user?.role !== 'entrepreneur') return;
                apiRequest('/api/orders', { token })
                  .then(({ orders: loadedOrders }) => setOrders(loadedOrders.map(toUiOrder)))
                  .catch(() => {});
              }}
            />
          )}
          {activePage === 'agri' && user?.role !== 'admin' && <AgriSimulationPage token={token} />}
          {user?.role === 'admin' && activePage === 'admin-users' && <AdminUsersPage token={token} currentUserId={user?.id} />}
          {user?.role === 'admin' && activePage === 'admin-audit' && <AdminAuditPage token={token} />}
          {activePage === 'history' && (
            <HistoryPage
              transactions={transactions}
              loading={transactionsLoading}
              error={transactionsError}
              role={user?.role}
              onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
              onReceipt={setReceiptOperation}
            />
          )}
        </div>
        <footer className="page-footer">
          <span>arboun<span className="brand-period">.</span> <span className="footer-copy">Finance inclusive, fondée sur la confiance.</span></span>
          <span>Prototype hackathon · 2026</span>
        </footer>
      </main>

      {receiptOperation && (
        <ReceiptModal
          operation={receiptOperation}
          onClose={() => setReceiptOperation(null)}
        />
      )}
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
              <label>Coût des matières (DT)<input name="materialsCost" value={orderDraft.materialsCost} onChange={updateOrderDraft} type="number" min="0.001" step="0.001" placeholder="3000" /><small>Requis pour calculer l’offre de financement à partir du bon vérifié.</small></label>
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
  return ({ overview: 'Vue d’ensemble', orders: 'Mes commandes', passport: 'Mon passeport', wallet: 'Mon portefeuille', history: 'Historique', review: 'Revue des preuves', assistant: 'Assistant IA', disputes: 'Litiges', agri: 'Simulation agricole', 'admin-users': 'Utilisateurs', 'admin-audit': 'Journal d’audit' })[page];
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

  const canConfirmArboun = shop.linkPurpose === 'arboun'
    && !shop.linkUsed
    && !shop.buyerArbounConfirmed;
  const canConfirmReceipt = shop.linkPurpose === 'receipt'
    && !shop.linkUsed
    && shop.approvedLotCount === Number(shop.offer?.nb_lots ?? 0)
    && !shop.receiptConfirmed;
  const lotCount = Number(shop.offer?.nb_lots ?? shop.productionLots.length);

  return (
    <main className="shop-page">
      <section className="shop-card">
        <a className="brand shop-brand" href="/"><span className="brand-mark">a</span><span>arboun<span className="brand-period">.</span></span></a>
        <div className="eyebrow">CONFIRMATION DE COMMANDE</div>
        <h1>{shop.title}</h1>
        <p className="shop-subtitle">{shop.expectedQuantity} {shop.itemType.toLowerCase()} · {shop.buyerName} · Réf. {shop.reference}</p>
        <p className="shop-subtitle">
          Lien à usage unique · expire le {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(shop.linkExpiresAt))}
        </p>

        <div className="shop-details">
          <div><span>Montant de la commande</span><strong>{money(shop.amount)}</strong></div>
          <div><span>Livraison prévue</span><strong>{new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date(`${shop.deliveryDate}T12:00:00`))}</strong></div>
          <div><span>{shop.receiptConfirmed
            ? 'Arboun déduit de la facture'
            : shop.buyerArbounConfirmed
              ? 'Arboun bloqué'
              : 'Arboun à bloquer'}</span><strong>{money(shop.offer?.arboun ?? 0)}</strong></div>
          <div><span>Reste à payer</span><strong>{money(shop.remainingAmount)} · {shop.paymentTermDays} jours après livraison</strong></div>
        </div>

        <section className="shop-lots" aria-label="Avancement des lots">
          <h2>Avancement des lots</h2>
          {shop.productionLots.map((lot) => (
            <div className="shop-lot-row" key={lot.lotNumber}>
              <span>Lot {lot.lotNumber}/{lotCount} · {lot.quantity} articles</span>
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
            <li>À la livraison, l’arboun de {money(shop.offer?.arboun ?? 0)} est déduit de la facture : il reste {money(shop.remainingAmount)} à payer, {shop.paymentTermDays} jours après la livraison.</li>
            <li>Les conditions de remboursement de l’arboun sont celles du contrat de la commande.</li>
            <li>Si la commande n’est pas livrée, l’arboun est rendu à la boutique.</li>
          </ol>
        </section>

        <div className="shop-status" role="status">
          {shop.linkUsed
            ? 'Ce lien à usage unique a déjà servi pour sa confirmation.'
            : shop.linkPurpose === 'arboun'
              ? shop.buyerArbounConfirmed
                ? 'L’arboun a déjà été confirmé. Ce lien ne peut pas confirmer la réception.'
                : `Ce lien permet uniquement de confirmer et bloquer l’arboun de ${money(shop.offer?.arboun ?? 0)}.`
              : shop.receiptConfirmed
                ? 'Réception confirmée ; la dernière étape de financement est débloquée (simulation).'
                : `Les ${lotCount} lots sont approuvés. Ce lien permet uniquement de confirmer la réception.`}
        </div>

        {error && <p className="form-error" role="alert">{error}</p>}
        {canConfirmArboun && <button
          className="button button-primary shop-action"
          disabled={busy}
          onClick={() => confirm('confirm-arboun')}
        >
          {busy ? 'Confirmation…' : `Je confirme et je bloque l’arboun de ${money(shop.offer?.arboun ?? 0)}`}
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

function PublicSupplierDeliveryPage({ token }) {
  const [delivery, setDelivery] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiRequest(`/api/public/supplier-delivery/${encodeURIComponent(token)}`)
      .then(({ delivery: loadedDelivery }) => {
        if (!cancelled) {
          setDelivery(loadedDelivery);
          setError('');
        }
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message);
      });
    return () => { cancelled = true; };
  }, [token]);

  async function confirmDelivery() {
    setBusy(true);
    setError('');
    try {
      const { delivery: confirmedDelivery } = await apiRequest(
        `/api/public/supplier-delivery/${encodeURIComponent(token)}/confirm`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setDelivery(confirmedDelivery);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  if (!delivery && !error) {
    return <main className="shop-page"><section className="shop-card"><p>Chargement de la livraison…</p></section></main>;
  }
  if (!delivery) {
    return <main className="shop-page"><section className="shop-card">
      <a className="brand shop-brand" href="/"><span className="brand-mark">a</span><span>arboun<span className="brand-period">.</span></span></a>
      <h1>QR fournisseur indisponible</h1><p role="alert">{error}</p>
    </section></main>;
  }

  return (
    <main className="shop-page">
      <section className="shop-card">
        <a className="brand shop-brand" href="/"><span className="brand-mark">a</span><span>arboun<span className="brand-period">.</span></span></a>
        <div className="eyebrow">CONFIRMATION FOURNISSEUR</div>
        <h1>Livraison des matières</h1>
        <p className="shop-subtitle">{delivery.supplier} · Commande {delivery.orderReference}</p>
        <div className="shop-details">
          <div><span>Commande</span><strong>{delivery.orderTitle}</strong></div>
          <div><span>Lot financé</span><strong>{delivery.lotNumber}/{delivery.totalLotCount} · {delivery.quantity} articles</strong></div>
          <div><span>Matières financées</span><strong>{money(delivery.amount)}</strong></div>
          <div><span>QR valable jusqu’au</span><strong>{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(delivery.expiresAt))}</strong></div>
        </div>
        <div className="shop-status" role="status">
          {delivery.confirmed
            ? 'La livraison de matières est confirmée. Cette confirmation sert au suivi ; elle ne modifie aucun paiement.'
            : 'En scannant ce QR, vous confirmez avoir livré les matières de ce lot à l’artisane.'}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {!delivery.confirmed && <button className="button button-primary shop-action" disabled={busy} onClick={confirmDelivery}>
          {busy ? 'Confirmation…' : 'Confirmer la livraison des matières'}
        </button>}
        <p className="shop-disclaimer">QR à usage unique, sans compte fournisseur. Il expire après 24 h. Les versements affichés sont simulés et ne sont pas déclenchés par cette confirmation.</p>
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
        <div><span>Coût · net artisane</span><strong>{money(analysis.financingCost)} · {money(analysis.sellerNetAmount)}</strong></div>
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

function BuyerAiOpinion({ opinion }) {
  if (!opinion) {
    return <section className="buyer-ai-opinion" aria-label="Avis IA sur l’acheteur">
      <h3>Avis IA sur l’acheteur</h3>
      <p className="score-analysis-pending">Calcul de l’avis…</p>
    </section>;
  }
  const levelClass = opinion.level === 'Favorable'
    ? 'favorable'
    : opinion.level === 'Défavorable' ? 'unfavorable' : 'verify';
  const statusLabels = { green: 'Vert', orange: 'Orange', red: 'Rouge' };

  return (
    <section className="buyer-ai-opinion" aria-label="Avis IA sur l’acheteur">
      <div className="buyer-ai-opinion-heading">
        <h3>Avis IA sur l’acheteur</h3>
        <span className={`buyer-ai-level buyer-ai-level-${levelClass}`}>{opinion.level}</span>
      </div>
      <p className="buyer-ai-advice">{opinion.advice}</p>
      {opinion.pointsToVerify.length > 0 && <div className="buyer-ai-points">
        <strong>Points à vérifier</strong>
        <ul>{opinion.pointsToVerify.map((control) => <li key={control.id}>{control.label}</li>)}</ul>
      </div>}
      <ul className="buyer-ai-controls" aria-label="Contrôles de l’avis">
        {opinion.controls.map((control) => (
          <li key={control.id}>
            <span className={`buyer-ai-status buyer-ai-status-${control.status}`}>{statusLabels[control.status]}</span>
            <span><strong>{control.label}</strong><small>{control.value}</small></span>
          </li>
        ))}
      </ul>
      <p className="buyer-ai-disclaimer">{opinion.source === 'gemini'
        ? 'Avis rédigé par IA à partir des contrôles ci-dessus.'
        : 'Avis de secours construit à partir des contrôles ci-dessus.'} La décision appartient au financeur.</p>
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
      {dossierError && <p className="form-error" role="alert">Impossible de charger les dossiers : {dossierError}</p>}
      {bayaOrders.length > 0 && <section className="review-baya-orders" aria-label="Dossiers de financement">
        <h2>Dossiers de financement</h2>
        {bayaOrders.map((order) => (
          <article className="panel review-baya-card" key={order.reference}>
            <div className="review-card-header">
              <div><div className="eyebrow">DOSSIER · {order.reference}</div><h3>{order.title}</h3></div>
              <span className="pill pill-progress"><i /> {order.status === 'completed' ? 'Terminée' : order.financeApproved ? 'Approuvé' : 'À approuver'}</span>
            </div>
            <div className="review-baya-conditions">
              <span className={order.offerAccepted ? 'condition-met' : ''}>Offre {order.offerAccepted ? 'acceptée' : 'en attente'}</span>
              <span className={order.buyerArbounConfirmed ? 'condition-met' : ''}>Arboun {order.buyerArbounConfirmed ? 'bloqué' : 'en attente'}</span>
              <span className={order.financeApproved ? 'condition-met' : ''}>Dossier financeur {order.financeApproved ? 'approuvé' : 'en attente'}</span>
            </div>
            <div className="review-portfolio-grid" aria-label="Résumé de l’offre calculée">
              <div><span>Lots</span><strong>{order.offer?.eligible ? order.offer.nb_lots : 'Non éligible'}</strong></div>
              <div><span>Matières</span><strong>{money(order.offer?.cout_matieres ?? 0)}</strong></div>
              <div><span>Coût financement</span><strong>{money(order.offer?.cout_financement ?? 0)}</strong></div>
              <div><span>Net artisane</span><strong>{money(order.offer?.net_artisane ?? 0)}</strong></div>
              <div><span>Solde</span><strong>{money(order.offer?.solde ?? 0)}</strong></div>
              <div><span>Plafond</span><strong>{money(order.offer?.plafond_financement ?? 0)}</strong></div>
            </div>
            {order.offer?.eligible === false && <p className="form-error" role="status">{order.offer.raisons?.[0] || 'Offre non éligible.'} {order.offer.conseil}</p>}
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
            {!order.financeApproved && order.status !== 'completed' && <BuyerAiOpinion opinion={order.buyerOpinion} />}
            <div className="review-baya-exposure">
              <span>Exposition cumulée</span><strong>{money(order.exposure ?? order.fundedExposure)}</strong>
              <small>Exposition cumulée issue des versements réellement enregistrés.</small>
              {order.openDisputeCount > 0 && <small className="review-baya-settlement" role="status">En revue humaine : {order.openDisputeCount} litige{order.openDisputeCount > 1 ? 's' : ''} ouvert{order.openDisputeCount > 1 ? 's' : ''}. Aucun nouveau versement ne sera effectué avant clôture.</small>}
              <small className="review-baya-settlement" role="status">{order.receiptConfirmed
                ? `Solde de ${money(order.finalBalancePaidAmount)} versé à l’artisane ; arboun de ${money(order.arbounReceivedAmount)} reçu du séquestre ; créance de ${money(numeric(order.amount) - numeric(order.deposit))} sur la boutique, échéance à ${order.paymentTermDays} jours ; exposition : ${money(order.exposure)}`
                : order.lastPayment
                  ? `Dernier versement effectué : ${money(order.lastPayment.amount)} ${order.lastPayment.eventType === 'production_lot' ? 'à l’artisane' : 'au fournisseur'}${order.lastPayment.lotNumber ? ` (lot ${order.lastPayment.lotNumber})` : ''}.`
                  : 'Aucun versement au fournisseur ou à l’artisane à ce stade.'}</small>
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
                ? `Les trois conditions sont réunies ; le fournisseur a reçu ${money(order.offer?.montants_par_lot?.[0]?.matieres_a_approbation ?? 0)} pour le lot 1.`
                : 'Cette approbation seule ne déclenche aucun versement.'}</span>
              <button
                className="button button-primary"
                disabled={order.financeApproved || order.status === 'completed' || order.offer?.eligible !== true}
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
                  <div className="eyebrow">RÉF. {proof.order.reference} · {proof.productionLotNumber ? `LOT ${proof.productionLotNumber}/${proof.order.totalLotCount ?? '—'}` : `ÉTAPE ${proof.stage + 1}`}</div>
                  <h2>{proof.productionLotNumber
                    ? `Lot ${proof.productionLotNumber}/${proof.order.totalLotCount ?? '—'} : ${proof.productionLotQuantity} ${proof.order.itemType.toLowerCase()} attendus`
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
  const passport = passportMetrics(orders);
  const isOfferOrder = hasOffer(selectedOrder);
  const associatedAmount = isOfferOrder
    ? selectedOrder.fundedExposure
      + (selectedOrder.receiptConfirmed ? numeric(selectedOrder.offer?.solde) : 0)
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
          <div className="stat-heading"><span>Historique vérifié</span><span className="stat-icon blue">◈</span></div>
          <strong>{passport.completedCount}</strong>
          <div className="stat-caption">Commandes terminées</div>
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
          {!isOfferOrder && <>
            <div className="order-progress-copy"><span>Avancement du financement</span><strong>{progress}%</strong></div>
            <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
          </>}
          <div className="steps-grid">
            {orderSteps.map((step, index) => {
              const isComplete = isStepComplete(selectedOrder, index);
              const isCurrent = selectedOrder.status !== 'Terminée' && index === currentStep;
              const currentProof = selectedOrder.proof?.stage === selectedOrder.stage
                && (!isOfferOrder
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
            {isOfferOrder && <>
              <div><span>Coût du financement</span><strong>{money(selectedOrder.financingCost)}</strong></div>
              <div><span>Net artisane</span><strong>{money(selectedOrder.offer?.net_artisane ?? selectedOrder.sellerNetAmount)}</strong></div>
            </>}
            <button className="button button-outline" onClick={onOpenOrders}>Détails de la commande <span>→</span></button>
          </div>
        </article>

        <aside className="panel passport-card">
          <div className="panel-header"><div><div className="eyebrow">VOTRE HISTORIQUE</div><h2>Passeport de fiabilité</h2></div><span className="passport-glyph">◈</span></div>
          <p>Les indicateurs décrivent uniquement les faits enregistrés sur vos commandes.</p>
          <div className="passport-metrics">
            <div><span>Commandes terminées</span><strong>{passport.completedCount}</strong></div>
            <div><span>Livraisons à temps</span><strong>{passport.onTimeCount} / {passport.deliveredCount}</strong></div>
            <div><span>Retards enregistrés</span><strong>{passport.lateCount}</strong></div>
            <div><span>Litiges</span><strong>{disputeSummary(passport)}</strong></div>
          </div>
          <p className="passport-prototype-note">Ce passeport n’est ni une note de solvabilité ni une garantie de financement.</p>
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
  onRevokeShopLinks,
  onCopyShopLink,
  onCreateSupplierQr,
  onRevokeSupplierQr,
  onCopySupplierQr,
  onAcceptBayaOffer,
  shopLink,
  supplierQr,
  proofError,
  scoreAnalysis,
  scoreAnalysisError,
}) {
  const isOfferOrder = hasOffer(selectedOrder);
  const currentLotProof = selectedOrder.proof?.productionLotNumber === selectedOrder.currentLotNumber
    ? selectedOrder.proof
    : null;
  const activeProof = isOfferOrder ? currentLotProof : selectedOrder.proof;
  const awaitingReview = activeProof?.status === 'pending_review';
  const isFinished = selectedOrder.status === 'Terminée';
  const orderSteps = stepsForOrder(selectedOrder);
  const productionLots = selectedOrder.productionLots.length
    ? selectedOrder.productionLots
    : (selectedOrder.offer?.montants_par_lot ?? []).map((lot) => ({
      lotNumber: lot.lot,
      quantity: lot.quantite,
      payoutAmount: numeric(lot.remuneration_a_validation),
      materialsAmount: numeric(lot.matieres_totales),
      materialsAtMidLot: numeric(lot.matieres_a_mi_lot),
      materialsAtApproval: numeric(lot.matieres_a_approbation),
      status: 'awaiting',
      materialsReleased: false,
      supplierDeliveryConfirmed: false,
    }));
  const activeLot = productionLots.find((lot) => lot.lotNumber === selectedOrder.currentLotNumber);
  const needsMidLotProof = isOfferOrder
    && numeric(activeLot?.materialsAtMidLot) > 0
    && !(activeProof?.proofType === 'mid_lot' && activeProof.status === 'approved');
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
            {isOfferOrder && <span>Boutique<strong>{selectedOrder.buyerName}</strong></span>}
            <span>Fournisseur<strong>{selectedOrder.supplier}</strong></span>
            <span>Type d’article<strong>{selectedOrder.itemType || 'Non précisé'}</strong></span>
            <span>Quantité attendue<strong>{selectedOrder.expectedQuantity ?? 'Non précisée'}</strong></span>
            <span>Livraison prévue<strong>{selectedOrder.date}</strong></span>
            <span>Arboun déclaré<strong>{money(selectedOrder.deposit)}</strong></span>
          </div>
          {isOfferOrder && <div className="baya-financial-summary">
            <span>Commande <strong>{money(selectedOrder.offer?.montant_commande ?? selectedOrder.amount)}</strong></span>
            <span>Matières · {offerLotCount(selectedOrder)} lots <strong>{money(selectedOrder.offer?.cout_matieres ?? selectedOrder.materialsCost)}</strong></span>
            <span>Coût du financement <strong>{money(selectedOrder.offer?.cout_financement ?? selectedOrder.financingCost)}</strong></span>
            <span>Net artisane <strong>{money(selectedOrder.offer?.net_artisane ?? selectedOrder.sellerNetAmount)}</strong></span>
          </div>}
          {isOfferOrder && <ScoreAnalysis analysis={scoreAnalysis} error={scoreAnalysisError} audience="entrepreneur" />}
          {isOfferOrder && <section className="baya-conditions" aria-label="Conditions avant tout versement">
            <div className="baya-conditions-heading">
              <div><strong>Trois conditions avant tout versement</strong><span>Un arboun bloqué seul ne déclenche aucun décaissement.</span></div>
              <div className="baya-offer-amounts"><span>Coût <strong>{money(selectedOrder.offer?.cout_financement ?? selectedOrder.financingCost)}</strong></span><span>Net artisane <strong>{money(selectedOrder.offer?.net_artisane ?? selectedOrder.sellerNetAmount)}</strong></span></div>
            </div>
            <div className="baya-condition-list">
              <div><span>1. L’artisane accepte l’offre</span><strong>{selectedOrder.offerAccepted ? 'Acceptée' : 'En attente'}</strong></div>
              <div><span>2. La boutique bloque l’arboun</span><strong>{selectedOrder.buyerArbounConfirmed ? 'Bloqué' : 'En attente'}</strong></div>
              <div><span>3. Le financeur approuve le dossier</span><strong>{selectedOrder.financeApproved ? 'Approuvé' : 'En attente'}</strong></div>
            </div>
            {!isFinished && <button
              className="button button-primary"
              disabled={selectedOrder.offerAccepted || selectedOrder.offer?.eligible !== true}
              onClick={() => onAcceptBayaOffer(selectedOrder.id)}
            >
              {selectedOrder.offerAccepted ? 'Offre acceptée' : 'J’accepte l’offre de financement'}
            </button>}
            {selectedOrder.offer?.eligible === false && <p className="form-error" role="status">{selectedOrder.offer.raisons?.[0] || 'Cette commande ne dispose pas d’une offre éligible.'} {selectedOrder.offer.conseil}</p>}
          </section>}
          {!isOfferOrder && <div className="detail-progress"><div className="order-progress-copy"><span>Progression du financement</span><strong>{progress}%</strong></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div></div>}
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
          {isOfferOrder && productionLots.length > 0 && <div className="production-lots">
            <strong>Production en {offerLotCount(selectedOrder)} lots</strong>
            {productionLots.map((lot) => (
              <div key={lot.lotNumber}>
                <div className="production-lot-row">
                  <span>Lot {lot.lotNumber}/{offerLotCount(selectedOrder)} · {lot.quantity} articles · {money(lot.payoutAmount)} à l’artisane</span>
                  <span>{lot.status === 'approved'
                    ? lot.decisionType === 'demo_advance'
                      ? 'Approuvé · avance de démonstration'
                      : `Approuvé · ${money(lot.payoutAmount)} versés`
                    : lot.status === 'pending_review'
                      ? 'À vérifier'
                      : lot.status === 'rejected'
                        ? 'Photo refusée · à renvoyer'
                        : selectedOrder.currentLotNumber === lot.lotNumber
                          ? 'Photo attendue'
                          : 'À venir'}</span>
                  <small>{lot.supplierDeliveryConfirmed
                    ? 'Livraison des matières confirmée par le fournisseur'
                    : lot.materialsReleased
                      ? `${money(lot.materialsAmount)} versés · livraison à confirmer`
                      : 'Matières en attente'}</small>
                </div>
                {lot.materialsReleased && <div className="supplier-delivery-tools">
                  <button
                    className="button button-outline"
                    disabled={isFinished || lot.supplierDeliveryConfirmed}
                    onClick={() => onCreateSupplierQr(selectedOrder.id, lot.lotNumber)}
                  >
                    {lot.supplierDeliveryConfirmed ? 'Livraison confirmée' : 'Créer le QR fournisseur'}
                  </button>
                  <button
                    className="button button-outline"
                    disabled={lot.supplierDeliveryConfirmed}
                    onClick={() => onRevokeSupplierQr(selectedOrder.id, lot.lotNumber)}
                  >
                    Révoquer le QR
                  </button>
                  {supplierQr?.reference === selectedOrder.id && supplierQr.lotNumber === lot.lotNumber && <div className="supplier-qr-panel">
                    <QRCodeSVG value={supplierQr.url} size={132} title={`QR de livraison du lot ${lot.lotNumber}`} />
                    <div className="supplier-qr-copy">
                      <strong>Livraison du lot {lot.lotNumber} · {money(supplierQr.amount)}</strong>
                      <span>Usage unique · expire le {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(supplierQr.expiresAt))}</span>
                      <input aria-label={`Lien QR fournisseur du lot ${lot.lotNumber}`} readOnly value={supplierQr.url} onFocus={(event) => event.target.select()} />
                      <button className="button button-outline" onClick={onCopySupplierQr}>Copier le lien</button>
                    </div>
                  </div>}
                </div>}
              </div>
            ))}
          </div>}
          {isOfferOrder && <div className="shop-link-panel">
            <div><strong>Lien de confirmation boutique</strong><span>Le lien correspond à l’étape disponible : arboun, puis réception après validation des lots prévus. Chaque lien est unique et expire après 24 h ; en créer un nouveau révoque les précédents.</span></div>
            <button
              className="button button-outline"
              disabled={isFinished}
              onClick={() => onCreateShopLink(selectedOrder.id)}
            >
              {isFinished ? 'Commande terminée' : 'Créer le lien disponible'}
            </button>
            <button
              className="button button-outline"
              onClick={() => onRevokeShopLinks(selectedOrder.id)}
            >
              Révoquer les liens actifs
            </button>
            {shopLink && <div className="shop-link-copy">
              <div>
                <span>{shopLink.purpose === 'arboun' ? 'Confirmation de l’arboun' : 'Confirmation de la réception'} · expire le {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(shopLink.expiresAt))}</span>
                <input aria-label="Lien public de la boutique" readOnly value={shopLink.url} onFocus={(event) => event.target.select()} />
              </div>
              <button className="button button-outline" onClick={onCopyShopLink}>Copier</button>
            </div>}
          </div>}
          {isOfferOrder && !isFinished && selectedOrder.stage === 0 && <div className="proof-box">
            <div className="proof-symbol">◷</div>
            <div className="proof-copy"><strong>Financement en attente des trois conditions</strong><span>Les {money(selectedOrder.offer?.montants_par_lot?.[0]?.matieres_a_approbation ?? 0)} de matières seront versés au fournisseur uniquement après acceptation de l’offre, blocage de l’arboun et approbation du financeur.</span></div>
          </div>}
          {isOfferOrder && !isFinished && selectedOrder.stage === 2 && <div className="proof-box">
            <div className="proof-symbol">◷</div>
            <div className="proof-copy"><strong>En attente de la réception boutique</strong><span>La confirmation sur le lien public débloquera le solde simulé de {money(selectedOrder.offer?.solde ?? 0)}.</span></div>
          </div>}
          {!isFinished && (!isOfferOrder || selectedOrder.stage === 1) && (
            <div className="proof-box">
              {awaitingReview ? <>
                <div className="proof-symbol">◷</div>
                <div className="proof-copy"><strong>{isOfferOrder ? `Photo du lot ${selectedOrder.currentLotNumber}/${offerLotCount(selectedOrder)} — en attente de vérification` : 'Preuve enregistrée — en attente de vérification'}</strong><span>{activeProof.name} · Une personne habilitée devra examiner ce document.</span></div>
                <button className="button button-outline" onClick={() => onDownloadProof(activeProof)}>Télécharger <span>↓</span></button>
                {!isOfferOrder && <button className="button button-outline" onClick={onUpload}>Ajouter une photo <span>↑</span></button>}
                {proofError && <p className="form-error" role="alert">{proofError}</p>}
                <p className="demo-disclaimer">Une personne financeuse doit examiner la preuve avant de débloquer l’étape suivante.</p>
              </> : activeProof?.status === 'rejected' ? <>
                <div className="proof-symbol proof-rejected">!</div>
                <div className="proof-copy"><strong>{isOfferOrder ? `Photo du lot ${selectedOrder.currentLotNumber}/${offerLotCount(selectedOrder)} refusée` : 'Preuve refusée'}</strong><span>{activeProof?.note || 'Ajoutez une nouvelle photo pour cette étape.'}</span></div>
                <button className="button button-primary" onClick={onUpload}>{isOfferOrder ? 'Renvoyer la photo du lot' : 'Envoyer une nouvelle preuve'} <span>↑</span></button>
                {proofError && <p className="form-error" role="alert">{proofError}</p>}
              </> : <>
                <div className="proof-symbol">▧</div>
                <div className="proof-copy"><strong>{isOfferOrder ? `${needsMidLotProof ? 'Photo de mi-lot' : 'Documenter le lot'} ${selectedOrder.currentLotNumber}/${offerLotCount(selectedOrder)}` : selectedOrder.status === 'À étudier' ? 'Joindre un justificatif' : 'Documenter une étape'}</strong><span>{isOfferOrder ? needsMidLotProof ? `Joignez la preuve de mi-lot pour débloquer ${money(activeLot?.materialsAtMidLot)} de matières.` : `Une photo pour les ${activeLot?.quantity ?? selectedOrder.expectedQuantity} articles du lot, avant le versement simulé de ${money(activeLot?.payoutAmount ?? 0)}.` : selectedOrder.status === 'À étudier' ? 'Ajoutez une photo pour compléter votre dossier en attente d’étude.' : 'Ajoutez une photo de votre lot pour documenter l’avancement.'}</span></div>
                <button className="button button-primary" onClick={onUpload}>{isOfferOrder ? 'Ajouter la photo du lot' : 'Ajouter une preuve'} <span>↑</span></button>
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

function PassportPage({ orders, onCreate, onPrint, onDownloadProof }) {
  const metrics = passportMetrics(orders);
  return (
    <div className="passport-page">
      <section className="welcome-row inner-welcome">
        <div><div className="eyebrow">HISTORIQUE DE VOTRE ACTIVITÉ</div><h1>Mon passeport</h1><p className="page-subtitle">Des faits vérifiables, présentés sans score automatique.</p></div>
        <button className="button button-primary create-button" onClick={onCreate}><span className="plus">＋</span> Nouvelle demande</button>
      </section>
      <section className="passport-layout">
        <article className="panel passport-summary">
          <div className="passport-summary-head"><div className="passport-large-glyph">◈</div><div><div className="eyebrow">PASSEPORT ARBOUN</div><h2>Faits enregistrés</h2><p>Calculés depuis les commandes terminées de votre compte</p></div></div>
          <div className="passport-metrics passport-metrics-large passport-facts">
            <div><span>Commandes terminées</span><strong>{metrics.completedCount}</strong></div>
            <div><span>Livraisons documentées</span><strong>{metrics.deliveredCount}</strong></div>
            <div><span>Livraisons à temps</span><strong>{metrics.onTimeCount}</strong></div>
            <div><span>Retards documentés</span><strong>{metrics.lateCount}</strong></div>
            <div><span>Date de livraison absente</span><strong>{metrics.missingDeliveryDateCount}</strong></div>
            <div><span>Litiges</span><strong>{disputeSummary(metrics)}</strong></div>
          </div>
          <button className="button button-outline passport-print-action" onClick={onPrint}>Imprimer / enregistrer en PDF</button>
        </article>
        <article className="panel passport-explainer">
          <div className="eyebrow">À LIRE AVANT DE PARTAGER</div><h2>Des indicateurs, pas une décision</h2>
          <ul className="passport-rules">
            <li>Seules les commandes marquées terminées alimentent les indicateurs de livraison.</li>
            <li>Un retard est calculé entre la date réelle de livraison et la date prévue.</li>
            <li>{metrics.disputesTracked
              ? 'Les litiges signalés sur vos commandes sont comptés, qu’ils soient ouverts ou clôturés ; le détail est dans « Litiges ».'
              : 'Les litiges ne sont pas suivis sur ce serveur ; leur absence ne peut donc pas être déduite.'}</li>
            <li>Vous choisissez si vous imprimez ce récapitulatif et à qui vous le transmettez.</li>
          </ul>
          <p className="passport-prototype-note">Le nombre de commandes et les délais ne constituent ni une note de solvabilité ni une garantie ou une décision de financement.</p>
        </article>
      </section>
      <section className="panel passport-history">
        <div className="panel-header"><div><div className="eyebrow">ÉLÉMENTS JUSTIFICATIFS</div><h2>Commandes terminées</h2></div></div>
        {metrics.completedOrders.length === 0
          ? <p className="passport-empty">Aucune commande terminée n’est enregistrée pour le moment.</p>
          : metrics.completedOrders.map((order) => (
            <article className="passport-evidence" key={order.id}>
              <div className="passport-evidence-heading">
                <div><strong>{order.title}</strong><small>{order.id} · {order.supplier}</small></div>
                <span className="pill pill-done"><i /> Terminée</span>
              </div>
              <div className="passport-evidence-facts">
                <span>Date prévue : <strong>{formatPassportDate(order.deliveryDate)}</strong></span>
                <span>Date réelle : <strong>{formatPassportDate(order.deliveredAt)}</strong></span>
                <span>Résultat : <strong>{!order.deliveredAt
                  ? 'Livraison non documentée'
                  : order.deliveryDelayDays > 0
                    ? `${order.deliveryDelayDays} jour${order.deliveryDelayDays === 1 ? '' : 's'} de retard`
                    : 'Livrée à temps'}</strong></span>
                <span>Réception boutique : <strong>{order.receiptConfirmedAt
                  ? `confirmée le ${formatPassportDate(order.receiptConfirmedAt)}`
                  : 'non renseignée'}</strong></span>
              </div>
              <div className="passport-evidence-proof">
                {order.proof
                  ? <><span>Dernière preuve : {order.proof.name} · {proofStatusLabel(order.proof.status)}</span>
                    <button className="text-button" onClick={() => onDownloadProof(order.proof, order.id)}>Télécharger la preuve <span>↓</span></button></>
                  : <span>Aucune preuve photographique enregistrée pour cette commande.</span>}
              </div>
            </article>
          ))}
      </section>
    </div>
  );
}

function WalletPage({ portfolio, loading, error, onRetry, onOpenHistory }) {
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
        <button className="button button-outline" onClick={onOpenHistory}>Journal complet <span>→</span></button>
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

function HistoryPage({ transactions, loading, error, onRetry, onReceipt, role }) {
  const isFinance = role === 'finance';
  return (
    <>
      <section className="welcome-row inner-welcome">
        <div>
          <div className="eyebrow">JOURNAL DES OPÉRATIONS</div>
          <h1>{isFinance ? 'Historique financier' : 'Mon historique'}</h1>
          <p className="page-subtitle">
            {isFinance
              ? 'Consultez les opérations simulées de toutes les commandes.'
              : 'Retrouvez les opérations liées à vos commandes et leurs reçus.'}
          </p>
        </div>
      </section>
      {error && <div className="wallet-load-error" role="alert">
        <p>Impossible de charger l’historique : {error}</p>
        <button className="button button-outline" onClick={onRetry}>Réessayer</button>
      </div>}
      {loading && <p className="wallet-loading" role="status">Chargement de l’historique…</p>}
      {!loading && !error && transactions.length === 0 && (
        <section className="panel history-empty">
          <strong>Aucune opération enregistrée</strong>
          <span>Les opérations apparaîtront ici au fur et à mesure de l’avancement des commandes.</span>
        </section>
      )}
      {!error && transactions.length > 0 && (
        <section className="panel history-panel">
          <div className="panel-header">
            <div><div className="eyebrow">REGISTRE SIMULÉ</div><h2>{transactions.length} opération{transactions.length > 1 ? 's' : ''}</h2></div>
          </div>
          <div className="wallet-table-wrap">
            <table className="wallet-table history-table">
              <thead><tr><th>Date</th><th>Commande</th><th>Opération</th><th>Partie concernée</th><th>Montant</th><th>Statut</th><th>Reçu</th></tr></thead>
              <tbody>{transactions.map((transaction) => (
                <tr key={transaction.id}>
                  <td>{transaction.date
                    ? new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                      .format(new Date(transaction.date))
                    : '—'}</td>
                  <td><strong>{transaction.orderTitle}</strong><small>{transaction.orderReference}</small></td>
                  <td>
                    <strong>{transaction.label}</strong>
                    <small>OP-{String(transaction.id).padStart(6, '0')}</small>
                    <small>{transaction.simulatedLabel}</small>
                  </td>
                  <td><strong>{transaction.counterparty}</strong><small>{transaction.partnerLabel}</small></td>
                  <td className={transaction.signedAmount < 0 ? 'history-amount outgoing' : 'history-amount'}>
                    {transaction.signedAmount > 0 ? '+' : ''}{money(transaction.signedAmount)}
                  </td>
                  <td><span className="wallet-operation-status">{transaction.status}</span></td>
                  <td><button className="receipt-button" onClick={() => onReceipt(transaction)}>Voir</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="wallet-disclaimer">Montants issus du journal des opérations simulées ; aucun transfert bancaire réel n’est effectué.</p>
        </section>
      )}
    </>
  );
}

function ReceiptModal({ operation, onClose }) {
  const date = operation.date
    ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(operation.date))
    : 'Date indisponible';

  return (
    <div className="receipt-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
        <div className="receipt-heading">
          <div><span className="eyebrow">ARBOUN · SUIVI FINANCIER</span><h2 id="receipt-title">Reçu d’opération simulée</h2></div>
          <button className="modal-close receipt-close" aria-label="Fermer le reçu" onClick={onClose}>×</button>
        </div>
        <p className="receipt-id">Référence opération <strong>OP-{String(operation.id).padStart(6, '0')}</strong></p>
        <dl className="receipt-details">
          <div><dt>Date</dt><dd>{date}</dd></div>
          <div><dt>Commande</dt><dd>{operation.orderTitle} · {operation.orderReference}</dd></div>
          <div><dt>Opération</dt><dd>{operation.label}</dd></div>
          <div><dt>Partie concernée</dt><dd>{operation.counterparty}</dd></div>
          <div><dt>Montant</dt><dd>{money(operation.amount)}</dd></div>
          <div><dt>Statut</dt><dd>{operation.status}</dd></div>
        </dl>
        <p className="receipt-disclaimer">
          Ce document confirme l’enregistrement d’une opération simulée dans Arboun. Il ne constitue pas un reçu bancaire ni une preuve de transfert réel.
        </p>
        <div className="receipt-actions">
          <button className="button button-outline" onClick={onClose}>Fermer</button>
          <button className="button button-primary" onClick={() => window.print()}>Imprimer / enregistrer en PDF</button>
        </div>
      </section>
    </div>
  );
}

export default App;
