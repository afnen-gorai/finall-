const {
  removeIntegrationTestOrders,
  removeProofFiles,
  resetBayaDemoOrder,
  runBayaDemoTransaction,
} = require('./demo-state');

async function resetDemo() {
  const filenames = await runBayaDemoTransaction(async (connection, order) => {
    const bayaFilenames = await resetBayaDemoOrder(connection, order.id);
    const integrationFilenames = await removeIntegrationTestOrders(connection);
    return [...bayaFilenames, ...integrationFilenames];
  });

  await removeProofFiles(filenames);
  console.log('ARB-BAYA-001 réinitialisée : arboun non confirmé, offre non acceptée, dossier financeur non approuvé, aucun lot déposé, réception non confirmée.');
  console.log('Les commandes de test des comptes integration-* et leurs preuves ont été supprimées.');
  console.log('Le passeport revient à 0/5 commandes honorées ; les anciens liens sont révoqués, créez-en un nouveau.');
}

resetDemo().catch((error) => {
  console.error('Échec de demo:reset:', error.message);
  process.exitCode = 1;
});
