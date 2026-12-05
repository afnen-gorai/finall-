const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const { createHash, randomBytes, randomUUID } = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../src/db');
const { app } = require('../src/index');
const { calculateOffer } = require('../src/offer');
const { createDemoProofPng } = require('../scripts/demo-proof');

const proofStoragePath = path.join(__dirname, '..', 'uploads', 'proofs');
const fixturePassword = `${randomUUID()}Aa1!`;

test('API end-to-end avec MySQL', {
  timeout: 60000,
  skip: process.env.RUN_MYSQL_INTEGRATION === 'true'
    ? false
    : 'Définissez RUN_MYSQL_INTEGRATION=true pour exécuter ce test avec MySQL.',
}, async (t) => {
  const suffix = randomUUID();
  const entrepreneurEmail = `integration-${suffix}@arboun.test`;
  const secondEntrepreneurEmail = `integration-other-${suffix}@arboun.test`;
  const financeEmail = `integration-finance-${suffix}@arboun.test`;
  let tokens;
  let orderReference;
  let integrationBuyerName;
  let server;
  let baseUrl;
  const originalVisionAnalyzer = app.locals.analyzeProductionPhoto;
  const originalOrderDocumentAnalyzer = app.locals.analyzeOrderDocument;
  const originalAssistantLlm = app.locals.assistantLlm;

  let connection;
  try {
    connection = await db.getConnection();
  } catch (error) {
    await db.end();
    throw new Error(`Impossible de se connecter à MySQL. Vérifiez DB_HOST, DB_PORT, DB_USER et DB_PASSWORD dans .env. Détail : ${error.code || error.message}`);
  }
  try {
    await connection.query(
      `SELECT u.role, o.status AS order_status, p.reviewed_by
       FROM users u
       LEFT JOIN orders o ON o.user_id = u.id
       LEFT JOIN order_proofs p ON p.order_id = o.id
       LIMIT 0`,
    );
    const [existingFinanceColumn] = await connection.query("SHOW COLUMNS FROM order_proofs LIKE 'reviewed_by'");
    assert.ok(existingFinanceColumn.length, 'Appliquez backend/schema.sql ou les migrations 001 et 002 avant les tests.');
    const [existingVisionColumn] = await connection.query("SHOW COLUMNS FROM order_proofs LIKE 'vision_consent'");
    const [existingQuantityColumn] = await connection.query("SHOW COLUMNS FROM orders LIKE 'expected_quantity'");
    const [existingFundingModelColumn] = await connection.query("SHOW COLUMNS FROM orders LIKE 'funding_model'");
    const [existingProductionLotColumn] = await connection.query("SHOW COLUMNS FROM order_proofs LIKE 'production_lot_id'");
    const [existingProofHashColumn] = await connection.query("SHOW COLUMNS FROM order_proofs LIKE 'file_sha256'");
    const [existingOrderDateColumn] = await connection.query("SHOW COLUMNS FROM orders LIKE 'order_date'");
    const [existingOfferAcceptanceColumn] = await connection.query("SHOW COLUMNS FROM orders LIKE 'offer_accepted_at'");
    const [existingFinanceApprovalColumn] = await connection.query("SHOW COLUMNS FROM orders LIKE 'finance_approved_at'");
    const [existingVisionErrorColumn] = await connection.query("SHOW COLUMNS FROM order_proofs LIKE 'vision_error_type'");
    const [existingVisionCacheHitColumn] = await connection.query("SHOW COLUMNS FROM order_proofs LIKE 'vision_cache_hit'");
    const [existingVisionCacheTable] = await connection.query("SHOW TABLES LIKE 'vision_analysis_cache'");
    const [existingScoreProfilesTable] = await connection.query("SHOW TABLES LIKE 'buyer_score_profiles'");
    const [existingShopLinksTable] = await connection.query("SHOW TABLES LIKE 'shop_confirmation_links'");
    const [existingSupplierDeliveryQrTable] = await connection.query("SHOW TABLES LIKE 'supplier_delivery_qrs'");
    const [existingNotificationsTable] = await connection.query("SHOW TABLES LIKE 'notifications'");
    const [existingBuyerAiReviewsTable] = await connection.query("SHOW TABLES LIKE 'buyer_ai_reviews'");
    const [existingOrderOffersTable] = await connection.query("SHOW TABLES LIKE 'order_offers'");
    const [existingOrderDocumentHashColumn] = await connection.query("SHOW COLUMNS FROM orders LIKE 'order_document_sha256'");
    const [existingOrderDocumentExtractedColumn] = await connection.query("SHOW COLUMNS FROM orders LIKE 'order_document_extracted'");
    const [existingLotDecisionTypeColumn] = await connection.query("SHOW COLUMNS FROM order_production_lots LIKE 'decision_type'");
    const [existingPaymentStatusColumn] = await connection.query("SHOW COLUMNS FROM simulated_payments LIKE 'status'");
    const [paymentEventTypeColumn] = await connection.query("SHOW COLUMNS FROM simulated_payments LIKE 'event_type'");
    const [paymentUniqueIndex] = await connection.query("SHOW INDEX FROM simulated_payments WHERE Key_name = 'uq_simulated_payments_order_event'");
    assert.ok(
      existingVisionColumn.length && existingQuantityColumn.length
        && existingFundingModelColumn.length && existingProductionLotColumn.length
        && existingProofHashColumn.length && existingOrderDateColumn.length
        && existingOfferAcceptanceColumn.length && existingFinanceApprovalColumn.length
        && existingVisionErrorColumn.length && existingVisionCacheHitColumn.length
        && existingVisionCacheTable.length && existingScoreProfilesTable.length
        && existingShopLinksTable.length && existingSupplierDeliveryQrTable.length
        && existingNotificationsTable.length && existingBuyerAiReviewsTable.length
        && existingOrderOffersTable.length
        && existingOrderDocumentHashColumn.length && existingOrderDocumentExtractedColumn.length
        && existingPaymentStatusColumn.length
        && existingLotDecisionTypeColumn.length
        && paymentEventTypeColumn[0]?.Type.includes('arboun_released')
        && paymentUniqueIndex.some((index) => Number(index.Non_unique) === 0),
      'Appliquez backend/schema.sql ou les migrations 001 à 018 avant les tests.',
    );
    await connection.query('SELECT id FROM order_proofs LIMIT 0');
    await connection.release();
  } catch (error) {
    connection.release();
    await db.end();
    throw new Error(`MySQL est joignable, mais le schéma Arboun est absent ou incomplet. Appliquez backend/schema.sql ou les migrations 001 à 018. Détail : ${error.code || error.message}`);
  }

  try {
    const financeHash = await bcrypt.hash(fixturePassword, 10);
    const [financeResult] = await db.query(
      'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
      [financeEmail, financeHash, 'finance'],
    );

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const request = async (route, { token, ...options } = {}) => fetch(`${baseUrl}${route}`, {
      ...options,
      headers: {
        ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });

    await t.test('authentification, inscription et contrôle des rôles', async () => {
      const registration = await request('/api/register', {
        method: 'POST',
        body: JSON.stringify({ email: entrepreneurEmail, password: fixturePassword }),
      });
      assert.equal(registration.status, 201);
      const entrepreneurAuth = await registration.json();
      assert.equal(typeof entrepreneurAuth.token, 'string');

      const meResponse = await request('/api/me', { token: entrepreneurAuth.token });
      assert.equal(meResponse.status, 200);
      const { user } = await meResponse.json();
      assert.equal(user.role, 'entrepreneur');

      const accessDenied = await request('/api/review/proofs', { token: entrepreneurAuth.token });
      assert.equal(accessDenied.status, 403);

      const unauthorized = await request('/api/orders');
      assert.equal(unauthorized.status, 401);
      assert.equal((await request('/api/transactions')).status, 401);

      const financeLogin = await request('/api/login', {
        method: 'POST',
        body: JSON.stringify({ email: financeEmail, password: fixturePassword }),
      });
      assert.equal(financeLogin.status, 200);
      const financeAuth = await financeLogin.json();
      const financeMe = await request('/api/me', { token: financeAuth.token });
      assert.equal((await financeMe.json()).user.role, 'finance');
      assert.equal((await request('/api/wallet', { token: financeAuth.token })).status, 403);
      tokens = { entrepreneur: entrepreneurAuth.token, finance: financeAuth.token };
      const entrepreneurNotifications = await request('/api/notifications', { token: tokens.entrepreneur });
      assert.deepEqual((await entrepreneurNotifications.json()).notifications, []);
      const financeNotifications = await request('/api/notifications', { token: tokens.finance });
      assert.deepEqual((await financeNotifications.json()).notifications, []);

      const financeCannotCreateOrder = await request('/api/orders', {
        token: financeAuth.token,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(financeCannotCreateOrder.status, 403);
    });

    assert.ok(tokens, 'Les jetons d’intégration doivent avoir été créés.');

    await t.test('l’agent connecté suit les étapes fixes et appelle Qwen une seule fois', async () => {
      let modelCalls = 0;
      let modelMessages;
      app.locals.assistantLlm = {
        ...originalAssistantLlm,
        chat: async (messages) => {
          modelCalls += 1;
          modelMessages = messages;
          return JSON.stringify({ reponse: 'Tous les paiements du prototype sont simulés.' });
        },
      };
      const response = await request('/api/assistant/agent', {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({ question: 'Les paiements sont-ils simulés ?' }),
      });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(modelCalls, 1);
      assert.equal(result.generator, 'qwen');
      assert.equal(result.model, originalAssistantLlm.model);
      assert.equal(result.answer, 'Tous les paiements du prototype sont simulés.');
      assert.deepEqual(result.steps, ['Aucune commande', '3 règles consultées']);
      assert.ok(result.passages.some((passage) => passage.id === 'paiements-simules'));
      assert.equal(result.disclaimer, 'Réponse générée par IA, à titre d’information.');
      assert.equal(modelMessages[0].role, 'system');
      assert.match(modelMessages[0].content, /Tu réponds uniquement/);
    });

    await t.test('lecture consentie du bon et saisie manuelle de secours', async () => {
      const orderImage = createDemoProofPng();
      const extractedDocument = {
        acheteur: 'Boutique Dar El Medina',
        matricule_fiscal: '1234567A',
        article: 'Sacs brodés',
        quantite: 100,
        prix_unitaire: 45,
        montant: 4500,
        date_commande: '2026-12-01',
        date_livraison: '2027-01-20',
        delai_paiement_jours: 45,
      };
      let analysisCalls = 0;
      app.locals.analyzeOrderDocument = async ({ imageBuffer, mimeType }) => {
        analysisCalls += 1;
        assert.ok(imageBuffer.length > 0);
        assert.equal(mimeType, 'image/png');
        return extractedDocument;
      };
      const uploadDocument = async (consent) => {
        const formData = new FormData();
        formData.append('document', new Blob([orderImage], { type: 'image/png' }), 'bon.png');
        formData.append('consent', String(consent));
        return request('/api/order-documents/analyze', {
          token: tokens.entrepreneur,
          method: 'POST',
          body: formData,
        });
      };
      assert.equal((await uploadDocument(false)).status, 400);
      assert.equal(analysisCalls, 0);
      const response = await uploadDocument(true);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).document, extractedDocument);
      assert.equal(analysisCalls, 1);

      app.locals.analyzeOrderDocument = async () => {
        throw new Error('Échec simulé du fournisseur.');
      };
      const unavailable = await uploadDocument(true);
      assert.equal(unavailable.status, 503);
      assert.match((await unavailable.json()).error, /saisir les champs manuellement/);
    });

    await t.test('validation des commandes et cloisonnement des comptes', async () => {
      const invalid = await request('/api/orders', {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({
          title: 'Commande invalide',
          itemType: 'Sacs tissés',
          expectedQuantity: 12,
          supplier: 'Fournisseur test',
          amount: 10000,
          deposit: 10000,
          deliveryDate: '2027-01-20',
        }),
      });
      assert.equal(invalid.status, 400);

      const secondRegistration = await request('/api/register', {
        method: 'POST',
        body: JSON.stringify({ email: secondEntrepreneurEmail, password: fixturePassword }),
      });
      assert.equal(secondRegistration.status, 201);
      const secondAuth = await secondRegistration.json();
      const secondMe = await request('/api/me', { token: secondAuth.token });
      assert.equal((await secondMe.json()).user.role, 'entrepreneur');
      tokens.otherEntrepreneur = secondAuth.token;

      const createResponse = await request('/api/orders', {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({
          title: 'Commande de test isolée',
          itemType: 'Sacs tissés',
          expectedQuantity: 12,
          supplier: 'Fournisseur de test',
          amount: 100000,
          deposit: 20000,
          deliveryDate: '2027-01-20',
        }),
      });
      assert.equal(createResponse.status, 201);
      const { order } = await createResponse.json();
      assert.equal(order.stage, 0);
      assert.equal(order.status, 'review');
      assert.equal(order.itemType, 'Sacs tissés');
      assert.equal(order.expectedQuantity, 12);

      const financeNotificationsResponse = await request('/api/notifications', { token: tokens.finance });
      const financeNotificationData = await financeNotificationsResponse.json();
      const createdOrderNotification = financeNotificationData.notifications.find(
        (notification) => notification.orderReference === order.id,
      );
      assert.equal(createdOrderNotification.title, 'Nouvelle commande à examiner');
      assert.equal(createdOrderNotification.destination, 'review');
      assert.equal(financeNotificationData.unreadCount, 1);
      const otherNotifications = await request('/api/notifications', { token: tokens.otherEntrepreneur });
      assert.deepEqual((await otherNotifications.json()).notifications, []);
      await request(`/api/notifications/${createdOrderNotification.id}/read`, {
        token: tokens.otherEntrepreneur,
        method: 'POST',
      });
      assert.equal((await (await request('/api/notifications', { token: tokens.finance })).json()).unreadCount, 1);
      await request(`/api/notifications/${createdOrderNotification.id}/read`, {
        token: tokens.finance,
        method: 'POST',
      });
      assert.equal((await (await request('/api/notifications', { token: tokens.finance })).json()).unreadCount, 0);

      const lowerAmountResponse = await request('/api/orders', {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({
          title: 'Commande à 4 500 DT',
          itemType: 'Sacs brodés',
          expectedQuantity: 25,
          supplier: 'Fournisseur de test',
          amount: 4500,
          deposit: 450,
          deliveryDate: '2027-01-20',
        }),
      });
      assert.equal(lowerAmountResponse.status, 201);
      assert.equal((await lowerAmountResponse.json()).order.amount, 4500);

      const inconsistent = await request('/api/orders', {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({
          title: 'Total incohérent',
          itemType: 'Sacs brodés',
          expectedQuantity: 25,
          supplier: 'Fournisseur de test',
          amount: 4500,
          deposit: 450,
          unitPrice: 40,
          orderDate: '2026-12-01',
          deliveryDate: '2027-01-20',
        }),
      });
      assert.equal(inconsistent.status, 400);

      const invalidDates = await request('/api/orders', {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({
          title: 'Dates incohérentes',
          itemType: 'Sacs brodés',
          expectedQuantity: 100,
          supplier: 'Fournisseur de test',
          amount: 4500,
          deposit: 450,
          unitPrice: 45,
          orderDate: '2027-02-01',
          deliveryDate: '2027-01-20',
        }),
      });
      assert.equal(invalidDates.status, 400);

      const orderWithDocumentData = await request('/api/orders', {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({
          title: '100 sacs brodés',
          itemType: 'Sacs brodés',
          expectedQuantity: 100,
          supplier: 'Fournisseur de test',
          amount: 4500,
          deposit: 450,
          buyerName: 'Boutique Dar El Medina',
          buyerTaxId: '1234567A',
          unitPrice: 45,
          orderDate: '2026-12-01',
          paymentTermDays: 45,
          deliveryDate: '2027-01-20',
        }),
      });
      assert.equal(orderWithDocumentData.status, 201);
      const { order: enrichedOrder } = await orderWithDocumentData.json();
      assert.equal(enrichedOrder.buyerName, 'Boutique Dar El Medina');
      assert.equal(enrichedOrder.unitPrice, 45);
      assert.equal(enrichedOrder.paymentTermDays, 45);

      const ownOrders = await request('/api/orders', { token: tokens.entrepreneur });
      assert.ok((await ownOrders.json()).orders.some((item) => item.id === order.id));

      const otherOrders = await request('/api/orders', { token: secondAuth.token });
      assert.equal((await otherOrders.json()).orders.some((item) => item.id === order.id), false);

      const crossAccountUpload = await request(`/api/orders/${order.id}/proofs`, {
        token: secondAuth.token,
        method: 'POST',
        body: new FormData(),
      });
      assert.equal(crossAccountUpload.status, 404);

      orderReference = order.id;
    });

    assert.ok(orderReference, 'La commande d’intégration doit avoir été créée.');
    const image = Buffer.concat([createDemoProofPng(), Buffer.from(suffix)]);

    await t.test('dépôt privé, revue, refus et nouvelle soumission', async () => {
      let visionCalls = 0;
      app.locals.analyzeProductionPhoto = async ({ expectedQuantity, itemType }) => {
        visionCalls += 1;
        assert.equal(expectedQuantity, 12);
        assert.equal(itemType, 'Sacs tissés');
        return {
          articleCount: 13,
          articleType: 'Sacs tissés',
          matchesOrder: true,
          confidence: 0.9,
          notes: 'Les articles sont visibles.',
        };
      };
      const upload = async (visionConsent = false, proofImage = image) => {
        const formData = new FormData();
        formData.append('proof', new Blob([proofImage], { type: 'image/png' }), 'preuve-integration.png');
        formData.append('visionConsent', String(visionConsent));
        return request(`/api/orders/${orderReference}/proofs`, {
          token: tokens.entrepreneur,
          method: 'POST',
          body: formData,
        });
      };

      const uploadResponse = await upload();
      assert.equal(uploadResponse.status, 201);
      const { proof } = await uploadResponse.json();
      assert.equal(proof.status, 'pending_review');
      assert.equal(proof.visionStatus, 'not_requested');
      assert.equal(visionCalls, 0);
      const proofNotifications = await request('/api/notifications', { token: tokens.finance });
      assert.ok((await proofNotifications.json()).notifications.some(
        (notification) => notification.title === 'Nouvelle preuve à examiner'
          && notification.orderReference === orderReference,
      ));

      const duplicateUpload = await upload();
      assert.equal(duplicateUpload.status, 409);

      const entrepreneurFile = await request(`/api/orders/${orderReference}/proofs/${proof.id}/file`, {
        token: tokens.entrepreneur,
      });
      assert.equal(entrepreneurFile.status, 200);
      assert.deepEqual(Buffer.from(await entrepreneurFile.arrayBuffer()), image);

      const financeFile = await request(`/api/orders/${orderReference}/proofs/${proof.id}/file`, {
        token: tokens.finance,
      });
      assert.equal(financeFile.status, 200);

      const queueResponse = await request('/api/review/proofs', { token: tokens.finance });
      assert.equal(queueResponse.status, 200);
      const queue = await queueResponse.json();
      const reviewItem = queue.proofs.find((item) => item.id === proof.id);
      assert.ok(reviewItem);
      assert.equal(reviewItem.assistance.depositRatio, 20);
      assert.equal(reviewItem.stage, 0);
      assert.equal(reviewItem.vision.status, 'not_requested');

      const rejectedWithoutNote = await request(`/api/review/proofs/${proof.id}/decision`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({ decision: 'rejected' }),
      });
      assert.equal(rejectedWithoutNote.status, 400);

      const entrepreneurDecision = await request(`/api/review/proofs/${proof.id}/decision`, {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({ decision: 'approved' }),
      });
      assert.equal(entrepreneurDecision.status, 403);

      const rejected = await request(`/api/review/proofs/${proof.id}/decision`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({ decision: 'rejected', note: 'Photo trop floue pour vérifier le lot.' }),
      });
      assert.equal(rejected.status, 200);
      assert.equal((await rejected.json()).order.stage, 0);
      const entrepreneurProofNotifications = await request('/api/notifications', { token: tokens.entrepreneur });
      const entrepreneurProofNotificationData = await entrepreneurProofNotifications.json();
      assert.ok(entrepreneurProofNotificationData.notifications.some(
        (notification) => notification.title === 'Preuve refusée'
          && notification.orderReference === orderReference,
      ));
      // Notifications expliquées : le refus porte sa raison, et une autre entrepreneuse ne voit rien de cette commande.
      const explainedRejection = entrepreneurProofNotificationData.explained.find(
        (event) => event.orderReference === orderReference && /refusé/.test(event.title),
      );
      assert.ok(explainedRejection, 'le refus apparaît dans le fil expliqué');
      assert.ok(explainedRejection.reason && explainedRejection.createdAt);
      const otherExplained = (await (await request('/api/notifications', { token: tokens.otherEntrepreneur })).json()).explained;
      assert.ok(!otherExplained.some((event) => event.orderReference === orderReference));

      const afterRejection = await request('/api/orders', { token: tokens.entrepreneur });
      const rejectedOrder = (await afterRejection.json()).orders.find((item) => item.id === orderReference);
      assert.equal(rejectedOrder.proof.status, 'rejected');
      assert.equal(rejectedOrder.proof.note, 'Photo trop floue pour vérifier le lot.');

      const resubmission = await upload(true);
      assert.equal(resubmission.status, 201);
      const { proof: newProof } = await resubmission.json();
      assert.equal(newProof.visionStatus, 'completed');
      assert.equal(visionCalls, 1);
      const analyzedQueue = await request('/api/review/proofs', { token: tokens.finance });
      const analyzedProof = (await analyzedQueue.json()).proofs.find((item) => item.id === newProof.id);
      assert.equal(analyzedProof.vision.articleCount, 13);
      assert.equal(analyzedProof.vision.suggestion, 'likely_consistent');
      const approved = await request(`/api/review/proofs/${newProof.id}/decision`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({ decision: 'approved' }),
      });
      assert.equal(approved.status, 200);
      assert.equal((await approved.json()).order.stage, 1);

      const finalOrders = await request('/api/orders', { token: tokens.entrepreneur });
      const advancedOrder = (await finalOrders.json()).orders.find((item) => item.id === orderReference);
      assert.equal(advancedOrder.stage, 1);
      assert.equal(advancedOrder.status, 'in_progress');
      assert.equal(advancedOrder.proof.status, 'approved');

      const [consentRows] = await db.query(
        'SELECT vision_consent, vision_consent_at FROM order_proofs WHERE id = ?',
        [newProof.id],
      );
      assert.equal(Number(consentRows[0].vision_consent), 1);
      assert.ok(consentRows[0].vision_consent_at);

      app.locals.analyzeProductionPhoto = async () => {
        throw new Error('Échec simulé du fournisseur.');
      };
      const failedImage = Buffer.concat([image, Buffer.from('failed-analysis')]);
      const failedAnalysisUpload = await upload(true, failedImage);
      assert.equal(failedAnalysisUpload.status, 201);
      const { proof: fallbackProof } = await failedAnalysisUpload.json();
      assert.equal(fallbackProof.visionStatus, 'unavailable');
      const fallbackQueue = await request('/api/review/proofs', { token: tokens.finance });
      const fallbackItem = (await fallbackQueue.json()).proofs.find((item) => item.id === fallbackProof.id);
      assert.equal(fallbackItem.vision.status, 'unavailable');
      assert.equal(fallbackItem.vision.consentGranted, true);
      assert.equal(fallbackItem.vision.unavailableReason, 'service indisponible');

      let reanalysisCalls = 0;
      app.locals.analyzeProductionPhoto = async ({ expectedQuantity, itemType }) => {
        reanalysisCalls += 1;
        assert.equal(expectedQuantity, 12);
        assert.equal(itemType, 'Sacs tissés');
        return {
          articleCount: 12,
          articleType: 'Sacs tissés',
          matchesOrder: true,
          confidence: 0.9,
          notes: 'La preuve est lisible.',
        };
      };
      const reanalysis = await request(`/api/review/proofs/${fallbackProof.id}/reanalyze`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(reanalysis.status, 200);
      assert.equal((await reanalysis.json()).visionStatus, 'completed');
      assert.equal(reanalysisCalls, 1);
      const reanalyzedQueue = await request('/api/review/proofs', { token: tokens.finance });
      const reanalyzedItem = (await reanalyzedQueue.json()).proofs.find((item) => item.id === fallbackProof.id);
      assert.equal(reanalyzedItem.vision.suggestion, 'likely_consistent');
    });

    await t.test('parcours Baya avec trois conditions, paiements par lot et exposition unique', async () => {
      const [entrepreneurRows] = await db.query(
        'SELECT id FROM users WHERE email = ?',
        [entrepreneurEmail],
      );
      const bayaReference = `ARB-BAYA-${randomUUID().slice(0, 12)}`;
      integrationBuyerName = `Acheteur integration ${suffix}`;
      await db.query(
        `INSERT INTO orders
          (reference, user_id, title, item_type, expected_quantity, supplier, amount, deposit, delivery_date,
           funding_model, buyer_name, financing_cost, seller_net_amount)
         VALUES (?, ?, '100 sacs brodés', 'Sacs brodés', 100, 'Fournisseur d’alfa', 4500, 0,
           '2027-01-20', 'baya_demo', ?, 225, 1275)`,
        [bayaReference, entrepreneurRows[0].id, integrationBuyerName],
      );
      await db.query(
        `INSERT INTO buyer_score_profiles
          (buyer_name, shop_age_years, honored_orders, average_payment_delay_days, late_orders)
         VALUES (?, 6, 14, 0, 0)`,
        [integrationBuyerName],
      );
      const [bayaRows] = await db.query('SELECT id FROM orders WHERE reference = ?', [bayaReference]);
      const bayaOffer = calculateOffer({
        orderAmount: '4500.000',
        materialsCost: '3000.000',
        orderQuantity: 100,
        buyerScore: 88,
        deliveryScore: 65,
        buyerKnown: true,
        documentValid: true,
      });
      assert.equal(bayaOffer.eligible, true);
      await db.query(
        'INSERT INTO order_offers (order_id, version, offer_json) VALUES (?, 1, ?)',
        [bayaRows[0].id, JSON.stringify(bayaOffer)],
      );
      for (const lot of bayaOffer.montants_par_lot) {
        await db.query(
          `INSERT INTO order_production_lots
            (order_id, lot_number, quantity, payout_amount, materials_amount, materials_at_approval,
             materials_at_mid_lot, materials_released_on_validation)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            bayaRows[0].id,
            lot.lot,
            lot.quantite,
            lot.remuneration_a_validation,
            lot.matieres_totales,
            lot.matieres_a_approbation,
            lot.matieres_a_mi_lot,
            lot.matieres_liberees_a_validation,
          ],
        );
      }

      const linkResponse = await request(`/api/orders/${bayaReference}/shop-link`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(linkResponse.status, 200);
      const { token: expiredToken, purpose, expiresAt } = await linkResponse.json();
      assert.equal(purpose, 'arboun');
      assert.match(expiredToken, /^[A-Za-z0-9_-]{43}$/);
      const expiryMs = Date.parse(expiresAt);
      assert.ok(expiryMs - Date.now() >= 23 * 60 * 60 * 1000);
      assert.ok(expiryMs - Date.now() <= 25 * 60 * 60 * 1000);
      const expiredRoute = `/api/public/shop/${expiredToken}`;
      const publicBefore = await request(expiredRoute);
      assert.equal(publicBefore.status, 200);
      const initialShop = (await publicBefore.json()).shop;
      assert.equal(initialShop.linkPurpose, 'arboun');
      assert.equal(initialShop.linkUsed, false);
      assert.equal(initialShop.amount, 4500);
      assert.equal(initialShop.deposit, 0);
      assert.equal(initialShop.remainingAmount, 4050);
      assert.equal(initialShop.paymentTermDays, 45);
      assert.equal(Object.prototype.hasOwnProperty.call(initialShop, 'financingCost'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(initialShop, 'sellerNetAmount'), false);
      assert.equal(initialShop.productionLots.length, 4);
      assert.equal((await request(`/api/public/shop/${randomBytes(32).toString('base64url')}`)).status, 404);
      await db.query(
        'UPDATE shop_confirmation_links SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND) WHERE token_hash = ?',
        [createHash('sha256').update(expiredToken).digest('hex')],
      );
      assert.equal((await request(expiredRoute)).status, 404);
      assert.equal((await request(`${expiredRoute}/confirm-arboun`, { method: 'POST' })).status, 404);

      const revokedLinkResponse = await request(`/api/orders/${bayaReference}/shop-link`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      const { token: revokedToken } = await revokedLinkResponse.json();
      const revokeResponse = await request(`/api/orders/${bayaReference}/shop-link/revoke`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(revokeResponse.status, 200);
      assert.equal((await revokeResponse.json()).revokedCount, 1);
      assert.equal((await request(`/api/public/shop/${revokedToken}`)).status, 404);

      const rotatedLinkResponse = await request(`/api/orders/${bayaReference}/shop-link`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      const { token: rotatedToken } = await rotatedLinkResponse.json();
      const activeLinkResponse = await request(`/api/orders/${bayaReference}/shop-link`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(activeLinkResponse.status, 200);
      const { token: shopToken } = await activeLinkResponse.json();
      assert.notEqual(shopToken, rotatedToken);
      assert.equal((await request(`/api/public/shop/${rotatedToken}`)).status, 404);
      const publicRoute = `/api/public/shop/${shopToken}`;
      const initialOrdersResponse = await request('/api/orders', { token: tokens.entrepreneur });
      const initialOrders = (await initialOrdersResponse.json()).orders;
      const initialBayaOrder = initialOrders.find((item) => item.id === bayaReference);
      assert.equal(initialBayaOrder.status, 'review');
      assert.equal(initialBayaOrder.offerAccepted, false);
      assert.equal(initialBayaOrder.financeApproved, false);
      assert.equal(initialBayaOrder.fundedExposure, 0);
      assert.equal(initialBayaOrder.materialsReleasedAmount, 0);
      assert.equal(initialOrders.filter((item) => item.status === 'completed').length, 0);

      const scoreResponse = await request(`/api/orders/${bayaReference}/analysis`, { token: tokens.entrepreneur });
      assert.equal(scoreResponse.status, 200);
      const { analysis } = await scoreResponse.json();
      assert.ok(analysis.buyer.score >= 80);
      assert.deepEqual(analysis.buyer.features, {
        anciennete_boutique: 6,
        nb_commandes_honorees: 14,
        retard_moyen_jours: 0,
        nb_retards: 0,
      });
      assert.equal(analysis.bayaReasons[0], '+ Aucun retard de paiement sur ses 14 commandes');
      assert.equal(analysis.arbounAmount, 450);
      assert.equal(analysis.financingCost, 225);
      assert.equal(analysis.sellerNetAmount, 1275);
      assert.equal((await request(`/api/orders/${bayaReference}/analysis`, { token: tokens.finance })).status, 200);
      const secondLogin = await request('/api/login', {
        method: 'POST',
        body: JSON.stringify({ email: secondEntrepreneurEmail, password: fixturePassword }),
      });
      assert.equal((await request(`/api/orders/${bayaReference}/analysis`, {
        token: (await secondLogin.json()).token,
      })).status, 404);

      let bayaVisionCalls = 0;
      const bayaImage = Buffer.concat([image, Buffer.from('baya-lot-cache')]);
      app.locals.analyzeProductionPhoto = async ({ expectedQuantity, itemType }) => {
        bayaVisionCalls += 1;
        assert.equal(expectedQuantity, 25);
        assert.equal(itemType, 'Sacs brodés');
        return {
          articleCount: 27,
          articleType: 'Sacs brodés',
          matchesOrder: true,
          confidence: 0.9,
          notes: 'Les éléments du lot sont visibles.',
        };
      };
      const uploadLotPhoto = async (visionConsent = false) => {
        const formData = new FormData();
        formData.append('proof', new Blob([bayaImage], { type: 'image/png' }), 'photo-lot.png');
        formData.append('visionConsent', String(visionConsent));
        return request(`/api/orders/${bayaReference}/proofs`, {
          token: tokens.entrepreneur,
          method: 'POST',
          body: formData,
        });
      };
      assert.equal((await uploadLotPhoto()).status, 409);
      assert.equal((await request(`/api/orders/${bayaReference}/lots/1/delivery-qr`, {
        token: tokens.entrepreneur,
        method: 'POST',
      })).status, 409);

      const arbounConfirmation = await request(`${publicRoute}/confirm-arboun`, { method: 'POST' });
      assert.equal(arbounConfirmation.status, 200);
      const confirmedShop = (await arbounConfirmation.json()).shop;
      assert.equal(confirmedShop.linkUsed, true);
      assert.equal(confirmedShop.deposit, 450);
      assert.equal(confirmedShop.materialsReleased, false);
      assert.equal(confirmedShop.stage, 0);
      const [paymentsAfterArboun] = await db.query(
        `SELECT COUNT(*) AS count FROM simulated_payments
         WHERE order_id = ? AND event_type IN ('materials_supplier', 'production_lot')`,
        [bayaRows[0].id],
      );
      assert.equal(Number(paymentsAfterArboun[0].count), 0);
      const arbounNotificationsResponse = await request('/api/notifications', { token: tokens.entrepreneur });
      assert.ok((await arbounNotificationsResponse.json()).notifications.some(
        (notification) => notification.title === 'Arboun confirmé'
          && notification.orderReference === bayaReference,
      ));
      assert.equal((await request(`${publicRoute}/confirm-arboun`, { method: 'POST' })).status, 409);
      const earlyReceiptLink = await request(`/api/orders/${bayaReference}/shop-link`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(earlyReceiptLink.status, 409);
      const arbounOnlyUpload = await uploadLotPhoto();
      assert.equal(arbounOnlyUpload.status, 409);
      assert.match((await arbounOnlyUpload.json()).error, /acceptation de l’offre, blocage de l’arboun et approbation du financeur/);
      assert.equal((await request(`${publicRoute}/confirm-receipt`, { method: 'POST' })).status, 404);
      const arbounOnlyDossiers = await request('/api/review/baya-orders', { token: tokens.finance });
      const arbounOnlyDossier = (await arbounOnlyDossiers.json()).orders.find((item) => item.reference === bayaReference);
      assert.equal(arbounOnlyDossier.fundedExposure, 0);

      const offerAcceptance = await request(`/api/orders/${bayaReference}/accept-offer`, {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(offerAcceptance.status, 200);
      assert.equal((await offerAcceptance.json()).materialsReleased, false);
      const repeatedOfferAcceptance = await request(`/api/orders/${bayaReference}/accept-offer`, {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(repeatedOfferAcceptance.status, 200);
      const [paymentsAfterOfferAcceptance] = await db.query(
        `SELECT COUNT(*) AS count FROM simulated_payments
         WHERE order_id = ? AND event_type IN ('materials_supplier', 'production_lot')`,
        [bayaRows[0].id],
      );
      assert.equal(Number(paymentsAfterOfferAcceptance[0].count), 0);
      const acceptedOrders = await request('/api/orders', { token: tokens.entrepreneur });
      assert.equal((await acceptedOrders.json()).orders.find((item) => item.id === bayaReference).fundedExposure, 0);
      assert.equal((await uploadLotPhoto()).status, 409);

      const dossierApproval = await request(`/api/review/baya-orders/${bayaReference}/approve`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(dossierApproval.status, 200);
      assert.equal((await dossierApproval.json()).materialsReleased, true);
      const financeApprovalNotifications = await request('/api/notifications', { token: tokens.entrepreneur });
      assert.ok((await financeApprovalNotifications.json()).notifications.some(
        (notification) =>         notification.title === 'Dossier approuvé'
          && notification.orderReference === bayaReference,
      ));
      const repeatedDossierApproval = await request(`/api/review/baya-orders/${bayaReference}/approve`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(repeatedDossierApproval.status, 200);
      const firstReleaseResponse = await request('/api/review/baya-orders', { token: tokens.finance });
      const firstRelease = (await firstReleaseResponse.json()).orders.find((item) => item.reference === bayaReference);
      assert.equal(firstRelease.fundedExposure, 750);
      assert.equal(firstRelease.exposure, 750);
      assert.equal(firstRelease.offerAccepted, true);
      assert.equal(firstRelease.buyerArbounConfirmed, true);
      assert.equal(firstRelease.financeApproved, true);
      const firstReleaseOrders = await request('/api/orders', { token: tokens.entrepreneur });
      const releasedOrder = (await firstReleaseOrders.json()).orders.find((item) => item.id === bayaReference);
      assert.equal(releasedOrder.materialsReleasedAmount, 750);
      assert.equal(releasedOrder.productionLots.find((lot) => lot.lotNumber === 1).supplierDeliveryConfirmed, false);
      const financeTransactionsResponse = await request('/api/transactions', { token: tokens.finance });
      const financeTransactions = (await financeTransactionsResponse.json()).transactions;
      const recordedArboun = financeTransactions.find(
        (transaction) => transaction.orderReference === bayaReference && transaction.eventType === 'arboun_locked',
      );
      assert.ok(recordedArboun);
      assert.equal(recordedArboun.status, 'Bloqué en séquestre');
      assert.equal(recordedArboun.counterparty, integrationBuyerName);
      assert.equal(typeof recordedArboun.id, 'number');
      assert.equal(typeof recordedArboun.date, 'string');
      const otherTransactionsResponse = await request('/api/transactions', { token: tokens.otherEntrepreneur });
      assert.equal((await otherTransactionsResponse.json()).transactions.some(
        (transaction) => transaction.orderReference === bayaReference,
      ), false);

      const expiredQrResponse = await request(`/api/orders/${bayaReference}/lots/1/delivery-qr`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(expiredQrResponse.status, 200);
      const { token: expiredQrToken, expiresAt: qrExpiresAt } = await expiredQrResponse.json();
      assert.ok(Date.parse(qrExpiresAt) - Date.now() >= 23 * 60 * 60 * 1000);
      assert.ok(Date.parse(qrExpiresAt) - Date.now() <= 25 * 60 * 60 * 1000);
      const expiredQrRoute = `/api/public/supplier-delivery/${expiredQrToken}`;
      const expiredQrHash = createHash('sha256').update(expiredQrToken).digest('hex');
      await db.query(
        'UPDATE supplier_delivery_qrs SET expires_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE token_hash = ?',
        [expiredQrHash],
      );
      assert.equal((await request(expiredQrRoute)).status, 404);
      assert.equal((await request(`${expiredQrRoute}/confirm`, { method: 'POST' })).status, 404);

      const revokedQrResponse = await request(`/api/orders/${bayaReference}/lots/1/delivery-qr`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      const { token: revokedQrToken } = await revokedQrResponse.json();
      const revokeQrResponse = await request(`/api/orders/${bayaReference}/lots/1/delivery-qr/revoke`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(revokeQrResponse.status, 200);
      assert.equal((await revokeQrResponse.json()).revokedCount, 1);
      assert.equal((await request(`/api/public/supplier-delivery/${revokedQrToken}`)).status, 404);

      const rotatedQrResponse = await request(`/api/orders/${bayaReference}/lots/1/delivery-qr`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      const { token: rotatedQrToken } = await rotatedQrResponse.json();
      const activeQrResponse = await request(`/api/orders/${bayaReference}/lots/1/delivery-qr`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(activeQrResponse.status, 200);
      const { token: activeQrToken, amount: qrAmount } = await activeQrResponse.json();
      assert.notEqual(activeQrToken, rotatedQrToken);
      const activeQrRoute = `/api/public/supplier-delivery/${activeQrToken}`;
      assert.equal((await request(`/api/public/supplier-delivery/${rotatedQrToken}`)).status, 404);
      const [paymentsBeforeQrConfirmation] = await db.query(
        'SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM simulated_payments WHERE order_id = ?',
        [bayaRows[0].id],
      );
      const publicDelivery = await request(activeQrRoute);
      assert.equal(publicDelivery.status, 200);
      const { delivery: pendingDelivery } = await publicDelivery.json();
      assert.equal(pendingDelivery.orderReference, bayaReference);
      assert.equal(pendingDelivery.lotNumber, 1);
      assert.equal(pendingDelivery.amount, qrAmount);
      assert.equal(pendingDelivery.confirmed, false);
      const deliveryConfirmation = await request(`${activeQrRoute}/confirm`, { method: 'POST' });
      assert.equal(deliveryConfirmation.status, 200);
      const { delivery: confirmedDelivery } = await deliveryConfirmation.json();
      assert.equal(confirmedDelivery.confirmed, true);
      const supplierNotificationsResponse = await request('/api/notifications', { token: tokens.entrepreneur });
      assert.ok((await supplierNotificationsResponse.json()).notifications.some(
        (notification) => notification.title === 'Livraison fournisseur confirmée'
          && notification.orderReference === bayaReference,
      ));
      assert.equal((await request(`${activeQrRoute}/confirm`, { method: 'POST' })).status, 409);
      assert.equal((await request(`/api/orders/${bayaReference}/lots/1/delivery-qr`, {
        token: tokens.entrepreneur,
        method: 'POST',
      })).status, 409);
      const [paymentsAfterQrConfirmation] = await db.query(
        'SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total FROM simulated_payments WHERE order_id = ?',
        [bayaRows[0].id],
      );
      assert.equal(Number(paymentsAfterQrConfirmation[0].count), Number(paymentsBeforeQrConfirmation[0].count));
      assert.equal(Number(paymentsAfterQrConfirmation[0].total), Number(paymentsBeforeQrConfirmation[0].total));
      const trackedOrderResponse = await request('/api/orders', { token: tokens.entrepreneur });
      const trackedOrder = (await trackedOrderResponse.json()).orders.find((item) => item.id === bayaReference);
      assert.equal(trackedOrder.productionLots.find((lot) => lot.lotNumber === 1).supplierDeliveryConfirmed, true);

      assert.equal((await request(`${publicRoute}/confirm-arboun`, { method: 'POST' })).status, 409);
      const [lotOneRows] = await db.query(
        'SELECT id FROM order_production_lots WHERE order_id = ? AND lot_number = 1',
        [bayaRows[0].id],
      );
      await assert.rejects(
        db.query(
          `INSERT INTO simulated_payments
            (order_id, production_lot_id, event_key, event_type, amount, counterparty)
           VALUES (?, ?, 'materials-lot-1', 'materials_supplier', 750, 'Fournisseur d’alfa')`,
          [bayaRows[0].id, lotOneRows[0].id],
        ),
        (error) => error.code === 'ER_DUP_ENTRY',
      );

      const expectedExposure = [1650, 2550, 3450, 3600];
      const expectedMaterialsReleased = [1500, 2250, 3000, 3000];
      for (let lotNumber = 1; lotNumber <= 4; lotNumber += 1) {
        const uploadResponse = await uploadLotPhoto(lotNumber <= 2);
        assert.equal(uploadResponse.status, 201);
        let { proof } = await uploadResponse.json();
        assert.equal(proof.stage, 1);
        assert.equal(proof.productionLotNumber, lotNumber);
        if (lotNumber === 1) {
          assert.equal(proof.visionStatus, 'completed');
          assert.equal(proof.analysisReused, false);
          assert.equal(bayaVisionCalls, 1);
          const [consentRows] = await db.query(
            'SELECT vision_consent, vision_consent_at FROM order_proofs WHERE id = ?',
            [proof.id],
          );
          assert.equal(Number(consentRows[0].vision_consent), 1);
          assert.ok(consentRows[0].vision_consent_at);
        }
        if (lotNumber === 2) {
          assert.equal(proof.visionStatus, 'completed');
          assert.equal(proof.analysisReused, true);
          assert.equal(bayaVisionCalls, 1);
          const fileSha256 = createHash('sha256').update(bayaImage).digest('hex');
          const [cachedRows] = await db.query(
            'SELECT file_sha256 FROM vision_analysis_cache WHERE file_sha256 = ?',
            [fileSha256],
          );
          assert.equal(cachedRows.length, 1);
        }
        assert.equal((await uploadLotPhoto()).status, 409);

        const queueResponse = await request('/api/review/proofs', { token: tokens.finance });
        const reviewItem = (await queueResponse.json()).proofs.find((item) => item.id === proof.id);
        assert.ok(reviewItem);
        assert.equal(reviewItem.productionLotNumber, lotNumber);
        assert.equal(reviewItem.productionLotQuantity, 25);
        assert.equal(reviewItem.possibleDuplicate, lotNumber > 1);
        if (lotNumber === 2) assert.equal(reviewItem.vision.reusedFromCache, true);
        if (lotNumber === 1) assert.equal(reviewItem.vision.suggestion, 'likely_consistent');
        if (lotNumber === 1) {
          const rejection = await request(`/api/review/proofs/${proof.id}/decision`, {
            token: tokens.finance,
            method: 'POST',
            body: JSON.stringify({ decision: 'rejected', note: 'Photo à reprendre.' }),
          });
          assert.equal(rejection.status, 200);
          const rejectedOrders = await request('/api/orders', { token: tokens.entrepreneur });
          assert.equal(
            (await rejectedOrders.json()).orders.find((item) => item.id === bayaReference)
              .productionLots.find((lot) => lot.lotNumber === 1).status,
            'rejected',
          );
          const replacementResponse = await uploadLotPhoto(true);
          assert.equal(replacementResponse.status, 201);
          proof = (await replacementResponse.json()).proof;
          assert.equal(proof.analysisReused, true);
          const replacementOrders = await request('/api/orders', { token: tokens.entrepreneur });
          assert.equal(
            (await replacementOrders.json()).orders.find((item) => item.id === bayaReference)
              .productionLots.find((lot) => lot.lotNumber === 1).status,
            'pending_review',
          );
          const replacementQueue = await request('/api/review/proofs', { token: tokens.finance });
          const replacementItem = (await replacementQueue.json()).proofs.find((item) => item.id === proof.id);
          assert.ok(replacementItem);
          assert.equal(replacementItem.possibleDuplicate, true);
        }
        const approval = await request(`/api/review/proofs/${proof.id}/decision`, {
          token: tokens.finance,
          method: 'POST',
          body: JSON.stringify({ decision: 'approved' }),
        });
        assert.equal(approval.status, 200);
        assert.equal((await approval.json()).order.stage, lotNumber === 4 ? 2 : 1);
        const exposureResponse = await request('/api/review/baya-orders', { token: tokens.finance });
        const exposureOrder = (await exposureResponse.json()).orders.find((item) => item.reference === bayaReference);
        assert.equal(exposureOrder.fundedExposure, expectedExposure[lotNumber - 1]);
        assert.equal(exposureOrder.exposure, expectedExposure[lotNumber - 1]);
        assert.equal(
          exposureOrder.productionLots.find((lot) => lot.lotNumber === lotNumber).decisionType,
          'finance_review',
        );
        const orderResponse = await request('/api/orders', { token: tokens.entrepreneur });
        assert.equal(
          (await orderResponse.json()).orders.find((item) => item.id === bayaReference).materialsReleasedAmount,
          expectedMaterialsReleased[lotNumber - 1],
        );
        if (lotNumber === 1) {
          const walletResponse = await request('/api/wallet', { token: tokens.entrepreneur });
          assert.equal(walletResponse.status, 200);
          const { portfolio } = await walletResponse.json();
          assert.deepEqual(portfolio.totals, {
            receivedByMe: 150,
            paidToSupplier: 1500,
            arbounInEscrow: 450,
            upcomingBalance: 1125,
          });
          const otherWalletResponse = await request('/api/wallet', { token: tokens.otherEntrepreneur });
          assert.deepEqual((await otherWalletResponse.json()).portfolio, {
            totals: {
              receivedByMe: 0,
              paidToSupplier: 0,
              arbounInEscrow: 0,
              upcomingBalance: 0,
            },
            operations: [],
          });
          const financeWalletResponse = await request('/api/review/baya-orders', { token: tokens.finance });
          const financeWalletOrder = (await financeWalletResponse.json()).orders
            .find((item) => item.reference === bayaReference);
          assert.deepEqual(financeWalletOrder.portfolio, {
            supplierPaid: 1500,
            artisanPaid: 150,
            arbounInEscrow: 450,
            exposure: 1650,
            shopReceivable: 0,
          });
        }
      }

      const beforeReceipt = await request(publicRoute);
      const beforeReceiptShop = (await beforeReceipt.json()).shop;
      assert.equal(beforeReceiptShop.approvedLotCount, 4);
      assert.equal(beforeReceiptShop.productionLots.every((lot) => lot.status === 'approved'), true);
      await db.query(
        "UPDATE order_production_lots SET decision_type = 'demo_advance' WHERE order_id = ? AND lot_number = 2",
        [bayaRows[0].id],
      );
      const artisanLotsResponse = await request('/api/orders', { token: tokens.entrepreneur });
      const artisanLots = (await artisanLotsResponse.json()).orders.find((item) => item.id === bayaReference).productionLots;
      assert.equal(artisanLots.find((lot) => lot.lotNumber === 2).decisionType, 'demo_advance');
      assert.equal(artisanLots.find((lot) => lot.lotNumber === 1).decisionType, 'finance_review');
      const shopLotsResponse = await request(publicRoute);
      const shopLots = (await shopLotsResponse.json()).shop.productionLots;
      assert.equal(shopLots.find((lot) => lot.lotNumber === 2).decisionType, 'demo_advance');
      const financeLotsResponse = await request('/api/review/baya-orders', { token: tokens.finance });
      const financeLots = (await financeLotsResponse.json()).orders.find((item) => item.reference === bayaReference).productionLots;
      assert.equal(financeLots.find((lot) => lot.lotNumber === 2).decisionType, 'demo_advance');
      const preReceiptDossierResponse = await request('/api/review/baya-orders', { token: tokens.finance });
      const preReceiptDossier = (await preReceiptDossierResponse.json()).orders.find((item) => item.reference === bayaReference);
      assert.deepEqual(preReceiptDossier.lastPayment, {
        eventType: 'production_lot',
        amount: 150,
        counterparty: 'Entrepreneur',
        lotNumber: 4,
      });

      const receiptLinkResponse = await request(`/api/orders/${bayaReference}/shop-link`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(receiptLinkResponse.status, 200);
      const { token: receiptToken, purpose: receiptPurpose } = await receiptLinkResponse.json();
      assert.equal(receiptPurpose, 'receipt');
      assert.notEqual(receiptToken, shopToken);
      const receiptRoute = `/api/public/shop/${receiptToken}`;
      const completedBeforeReceipt = (await (await request('/api/orders', { token: tokens.entrepreneur })).json())
        .orders.filter((item) => item.status === 'completed');
      assert.equal(completedBeforeReceipt.length, 0);
      assert.equal((await request(`${publicRoute}/confirm-receipt`, { method: 'POST' })).status, 404);
      const receiptLinkShop = (await (await request(receiptRoute)).json()).shop;
      assert.equal(receiptLinkShop.linkPurpose, 'receipt');
      assert.equal(receiptLinkShop.linkUsed, false);

      const openDisputeResponse = await request(`/api/orders/${bayaReference}/disputes`, {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({
          reason: 'qualite',
          description: 'Un problème de qualité doit être examiné avant le règlement final.',
        }),
      });
      assert.equal(openDisputeResponse.status, 201);
      const { dispute } = await openDisputeResponse.json();
      const humanReview = (await (await request('/api/review/baya-orders', { token: tokens.finance })).json())
        .orders.find((item) => item.reference === bayaReference);
      assert.equal(humanReview.reviewState, 'en revue humaine');
      const blockedReceipt = await request(`${receiptRoute}/confirm-receipt`, { method: 'POST' });
      assert.equal(blockedReceipt.status, 409);
      assert.match((await blockedReceipt.json()).error, /litige.*ouvert/i);
      const [paymentsBeforeDisputeClose] = await db.query(
        `SELECT COUNT(*) AS count FROM simulated_payments
         WHERE order_id = ? AND event_type = 'final_balance'`,
        [bayaRows[0].id],
      );
      assert.equal(Number(paymentsBeforeDisputeClose[0].count), 0);
      const closeDispute = await request(`/api/disputes/${dispute.id}/resolve`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({ status: 'resolu', resolution: 'Le dossier a été examiné et le règlement peut reprendre.' }),
      });
      assert.equal(closeDispute.status, 200);

      const receiptConfirmation = await request(`${receiptRoute}/confirm-receipt`, { method: 'POST' });
      assert.equal(receiptConfirmation.status, 200);
      const receiptNotificationsResponse = await request('/api/notifications', { token: tokens.entrepreneur });
      assert.ok((await receiptNotificationsResponse.json()).notifications.some(
        (notification) => notification.title === 'Réception confirmée'
          && notification.orderReference === bayaReference,
      ));
      const completedShop = (await receiptConfirmation.json()).shop;
      assert.equal(completedShop.linkUsed, true);
      assert.equal(completedShop.receiptConfirmed, true);
      assert.equal(completedShop.status, 'completed');
      assert.equal(completedShop.remainingAmount, 4050);
      assert.equal((await request(`${receiptRoute}/confirm-receipt`, { method: 'POST' })).status, 409);
      const completedOrdersResponse = await request('/api/orders', { token: tokens.entrepreneur });
      const completedOrders = (await completedOrdersResponse.json()).orders
        .filter((item) => item.status === 'completed');
      assert.equal(completedOrders.length, 1);
      assert.equal(completedOrders[0].id, bayaReference);
      assert.ok(completedOrders[0].deliveredAt);
      assert.equal(completedOrders[0].deliveryDelayDays, 0);
      assert.equal(completedOrders[0].deliveredOnTime, true);
      assert.ok(completedOrders[0].receiptConfirmedAt);
      const finalDossiers = await request('/api/review/baya-orders', { token: tokens.finance });
      const finalDossier = (await finalDossiers.json()).orders.find((item) => item.reference === bayaReference);
      assert.equal(finalDossier.fundedExposure, 3600);
      assert.equal(finalDossier.exposure, 3825);
      assert.equal(finalDossier.arbounReceivedAmount, 450);
      assert.equal(finalDossier.finalBalancePaidAmount, 675);
      assert.equal(finalDossier.paymentTermDays, 45);
      assert.deepEqual(finalDossier.portfolio, {
        supplierPaid: 3000,
        artisanPaid: 1275,
        arbounInEscrow: 0,
        exposure: 3825,
        shopReceivable: 4050,
      });
      const finalWalletResponse = await request('/api/wallet', { token: tokens.entrepreneur });
      assert.deepEqual((await finalWalletResponse.json()).portfolio.totals, {
        receivedByMe: 1275,
        paidToSupplier: 3000,
        arbounInEscrow: 0,
        upcomingBalance: 0,
      });

      const [payments] = await db.query(
        `SELECT event_type, amount, COUNT(*) AS event_count
         FROM simulated_payments WHERE order_id = ? GROUP BY event_type, amount`,
        [bayaRows[0].id],
      );
      const paymentCounts = new Map(payments.map((payment) => [
        `${payment.event_type}:${Number(payment.amount)}`,
        Number(payment.event_count),
      ]));
      assert.equal(paymentCounts.get('arboun_locked:450'), 1);
      assert.equal(paymentCounts.get('arboun_released:450'), 1);
      assert.equal(paymentCounts.get('materials_supplier:750'), 4);
      assert.equal(paymentCounts.has('materials_supplier:3000'), false);
      assert.equal(paymentCounts.get('production_lot:150'), 4);
      assert.equal(paymentCounts.get('final_balance:675'), 1);
      assert.equal(paymentCounts.get('financing_cost:225'), 1);

      const [proofLots] = await db.query(
        `SELECT p.stage, l.lot_number FROM order_proofs p
         JOIN order_production_lots l ON l.id = p.production_lot_id
         WHERE p.order_id = ? ORDER BY l.lot_number`,
        [bayaRows[0].id],
      );
      assert.equal(proofLots.length, 5);
      assert.equal(proofLots.every((proof) => Number(proof.stage) === 1), true);
      assert.deepEqual(proofLots.map((proof) => Number(proof.lot_number)), [1, 1, 2, 3, 4]);
    });

    await t.test('T06 libère la deuxième tranche uniquement après une preuve de mi-lot approuvée', async () => {
      const [ownerRows] = await db.query('SELECT id FROM users WHERE email = ?', [entrepreneurEmail]);
      const reference = `ARB-T06-${randomUUID().slice(0, 12)}`;
      const offer = calculateOffer({
        orderAmount: '4500.000',
        materialsCost: '3000.000',
        orderQuantity: 100,
        buyerScore: 88,
        deliveryScore: 60,
        buyerKnown: true,
        documentValid: true,
      });
      assert.equal(offer.eligible, true);
      assert.equal(offer.montants_par_lot[0].matieres_a_approbation, '375.000');
      assert.equal(offer.montants_par_lot[0].matieres_a_mi_lot, '375.000');
      const [orderResult] = await db.query(
        `INSERT INTO orders
          (reference, user_id, title, item_type, expected_quantity, supplier, amount, deposit, delivery_date,
           buyer_name, materials_cost, financing_cost, seller_net_amount)
         VALUES (?, ?, 'Paniers de test T06', 'Paniers', 100, 'Fournisseur T06', 4500, 0,
           '2027-01-20', ?, 3000, ?, ?)`,
        [reference, ownerRows[0].id, integrationBuyerName, offer.cout_financement, offer.net_artisane],
      );
      await db.query(
        'INSERT INTO order_offers (order_id, version, offer_json) VALUES (?, 1, ?)',
        [orderResult.insertId, JSON.stringify(offer)],
      );
      const linkResponse = await request(`/api/orders/${reference}/shop-link`, {
        token: tokens.entrepreneur,
        method: 'POST',
      });
      assert.equal(linkResponse.status, 200);
      const { token: shopToken } = await linkResponse.json();
      assert.equal((await request(`/api/public/shop/${shopToken}/confirm-arboun`, { method: 'POST' })).status, 200);
      const acceptance = await request(`/api/orders/${reference}/accept-offer`, {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(acceptance.status, 200);
      const approval = await request(`/api/review/baya-orders/${reference}/approve`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(approval.status, 200);

      const upload = async (proofType) => {
        const formData = new FormData();
        formData.append('proof', new Blob([Buffer.concat([createDemoProofPng(), Buffer.from(`T06-${proofType}-${suffix}`)])], { type: 'image/png' }), 'preuve-t06.png');
        formData.append('proofType', proofType);
        return request(`/api/orders/${reference}/proofs`, {
          token: tokens.entrepreneur,
          method: 'POST',
          body: formData,
        });
      };
      const midLotUpload = await upload('mid_lot');
      assert.equal(midLotUpload.status, 201);
      const { proof: midLotProof } = await midLotUpload.json();
      const midLotApproval = await request(`/api/review/proofs/${midLotProof.id}/decision`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({ decision: 'approved' }),
      });
      assert.equal(midLotApproval.status, 200);
      const [midLotPayments] = await db.query(
        `SELECT event_key, amount FROM simulated_payments
         WHERE order_id = ? AND event_type = 'materials_supplier' ORDER BY id`,
        [orderResult.insertId],
      );
      assert.deepEqual(midLotPayments.map((payment) => Number(payment.amount)), [375, 375]);
      assert.equal((await upload('mid_lot')).status, 409);

      const endUpload = await upload('end');
      assert.equal(endUpload.status, 201);
      const { proof: endProof } = await endUpload.json();
      const endApproval = await request(`/api/review/proofs/${endProof.id}/decision`, {
        token: tokens.finance,
        method: 'POST',
        body: JSON.stringify({ decision: 'approved' }),
      });
      assert.equal(endApproval.status, 200);
      const [lotTwoMaterials] = await db.query(
        `SELECT amount FROM simulated_payments
         WHERE order_id = ? AND event_key = 'materials-lot-2'`,
        [orderResult.insertId],
      );
      assert.equal(Number(lotTwoMaterials[0].amount), 375);
    });

    await t.test('T07 refuse toute acceptation dont le besoin dépasse le plafond calculé', async () => {
      const [ownerRows] = await db.query('SELECT id FROM users WHERE email = ?', [entrepreneurEmail]);
      const reference = `ARB-T07-${randomUUID().slice(0, 12)}`;
      const offer = calculateOffer({
        orderAmount: '4500.000',
        materialsCost: '3000.000',
        orderQuantity: 100,
        buyerScore: 60,
        deliveryScore: 65,
        buyerKnown: true,
        documentValid: true,
      });
      assert.equal(offer.eligible, false);
      const [orderResult] = await db.query(
        `INSERT INTO orders
          (reference, user_id, title, item_type, expected_quantity, supplier, amount, deposit, delivery_date)
         VALUES (?, ?, 'Commande au-dessus du plafond', 'Sacs', 100, 'Fournisseur T07', 4500, 0, '2027-01-20')`,
        [reference, ownerRows[0].id],
      );
      await db.query(
        'INSERT INTO order_offers (order_id, version, offer_json) VALUES (?, 1, ?)',
        [orderResult.insertId, JSON.stringify(offer)],
      );
      const response = await request(`/api/orders/${reference}/accept-offer`, {
        token: tokens.entrepreneur,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /plafond/i);
      const [payments] = await db.query(
        'SELECT COUNT(*) AS count FROM simulated_payments WHERE order_id = ?',
        [orderResult.insertId],
      );
      assert.equal(Number(payments[0].count), 0);
    });
  } finally {
    app.locals.analyzeProductionPhoto = originalVisionAnalyzer;
    app.locals.analyzeOrderDocument = originalOrderDocumentAnalyzer;
    app.locals.assistantLlm = originalAssistantLlm;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    try {
      const [proofFiles] = await db.query(
        `SELECT p.stored_filename
         FROM order_proofs p
         JOIN orders o ON o.id = p.order_id
         JOIN users u ON u.id = o.user_id
         WHERE u.email IN (?, ?, ?)`,
        [entrepreneurEmail, secondEntrepreneurEmail, financeEmail],
      );
      for (const proof of proofFiles) {
        const filePath = path.join(proofStoragePath, proof.stored_filename);
        if (path.dirname(filePath) !== proofStoragePath) continue;
        try {
          await fs.unlink(filePath);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      await db.query('DELETE FROM users WHERE email IN (?, ?, ?)', [
        entrepreneurEmail,
        secondEntrepreneurEmail,
        financeEmail,
      ]);
      if (integrationBuyerName) {
        await db.query('DELETE FROM buyer_score_profiles WHERE buyer_name = ?', [integrationBuyerName]);
      }
    } finally {
      await db.end();
    }
  }
});
