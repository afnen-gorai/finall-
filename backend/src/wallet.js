const paymentDetails = {
  arboun_locked: {
    category: 'escrow',
    label: 'Arboun bloqué en séquestre',
    partnerLabel: 'wallet agréé · séquestre',
  },
  arboun_released: {
    category: 'escrow',
    label: 'Arboun libéré du séquestre',
    partnerLabel: 'wallet agréé · séquestre',
  },
  materials_supplier: {
    category: 'supplier',
    label: 'Matières versées au fournisseur',
    partnerLabel: 'institution agréée · financement',
  },
  production_lot: {
    category: 'artisan_receipt',
    label: 'Avance de production',
    partnerLabel: 'institution agréée · financement',
  },
  final_balance: {
    category: 'artisan_receipt',
    label: 'Solde versé à la livraison',
    partnerLabel: 'institution agréée · financement',
  },
  financing_cost: {
    category: 'financing_cost',
    label: 'Coût du financement',
    partnerLabel: 'institution agréée · financement',
  },
};

function toIsoDate(value) {
  return value ? new Date(value).toISOString() : null;
}

function paymentAmount(payment) {
  const amount = Number(payment.amount);
  return payment.event_type === 'arboun_released' || payment.event_type === 'financing_cost'
    ? -amount
    : amount;
}

function buildWallet(orders, payments) {
  const orderById = new Map(orders.map((order) => [Number(order.id), order]));
  const receivedByOrder = new Map();
  const operations = payments.map((payment) => {
    const details = paymentDetails[payment.event_type];
    if (!details) throw new Error(`Type de paiement simulé non pris en charge : ${payment.event_type}`);
    const order = orderById.get(Number(payment.order_id));
    const amount = paymentAmount(payment);
    if (details.category === 'artisan_receipt') {
      const orderId = Number(payment.order_id);
      receivedByOrder.set(orderId, (receivedByOrder.get(orderId) || 0) + amount);
    }
    return {
      id: `payment-${payment.id}`,
      orderReference: order?.reference ?? '',
      orderTitle: order?.title ?? '',
      date: toIsoDate(payment.created_at),
      label: details.label,
      amount,
      category: details.category,
      partnerLabel: details.partnerLabel,
      status: payment.event_type === 'arboun_released' ? 'Libéré' : 'Confirmée',
      simulatedLabel: 'opération simulée',
    };
  });

  for (const order of orders) {
    const orderId = Number(order.id);
    const receiptConfirmed = Boolean(order.receipt_confirmed_at);
    if (
      !receiptConfirmed
      && order.offer_accepted_at
      && order.buyer_arboun_confirmed_at
      && order.finance_approved_at
    ) {
      const due = Math.max(
        Number(order.seller_net_amount) - (receivedByOrder.get(orderId) || 0),
        0,
      );
      if (due > 0) {
        operations.push({
          id: `upcoming-${orderId}`,
          orderReference: order.reference,
          orderTitle: order.title,
          date: toIsoDate(order.updated_at || order.created_at),
          label: 'Solde à venir',
          amount: due,
          category: 'upcoming',
          partnerLabel: 'institution agréée · financement',
          status: 'À venir',
          simulatedLabel: 'opération simulée',
        });
      }
    }
    if (receiptConfirmed) {
      operations.push({
        id: `coverage-${orderId}`,
        orderReference: order.reference,
        orderTitle: order.title,
        date: toIsoDate(order.receipt_confirmed_at),
        label: 'Couverture de la créance boutique',
        amount: 0,
        category: 'coverage',
        partnerLabel: 'assureur · couverture à la livraison',
        status: 'Information · aucun versement',
        simulatedLabel: 'opération simulée',
      });
    }
  }

  operations.sort((left, right) => (
    (right.date ? new Date(right.date).getTime() : 0)
    - (left.date ? new Date(left.date).getTime() : 0)
  ));

  const sumCategory = (category) => operations
    .filter((operation) => operation.category === category)
    .reduce((total, operation) => total + operation.amount, 0);

  return {
    totals: {
      receivedByMe: sumCategory('artisan_receipt'),
      paidToSupplier: sumCategory('supplier'),
      arbounInEscrow: sumCategory('escrow'),
      upcomingBalance: sumCategory('upcoming'),
    },
    operations,
  };
}

function buildFinancePortfolio(order, payments) {
  for (const payment of payments) {
    if (!paymentDetails[payment.event_type]) {
      throw new Error(`Type de paiement simulé non pris en charge : ${payment.event_type}`);
    }
  }
  const sumTypes = (...types) => payments
    .filter((payment) => types.includes(payment.event_type))
    .reduce((total, payment) => total + Number(payment.amount), 0);
  const supplierPaid = sumTypes('materials_supplier');
  const artisanPaid = sumTypes('production_lot', 'final_balance');
  const escrowLocked = sumTypes('arboun_locked');
  const escrowReleased = sumTypes('arboun_released');
  const funded = supplierPaid + sumTypes('production_lot');
  const finalBalance = sumTypes('final_balance');

  return {
    supplierPaid,
    artisanPaid,
    arbounInEscrow: escrowLocked - escrowReleased,
    exposure: funded + finalBalance - escrowReleased,
    shopReceivable: order.receipt_confirmed_at
      ? Number(order.amount) - Number(order.deposit)
      : 0,
  };
}

module.exports = { buildFinancePortfolio, buildWallet };
