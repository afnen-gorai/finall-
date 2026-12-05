# Utiliser l'application Arboun (espace entrepreneuse)

## Créer un compte et se connecter
Sur la page d'accueil, « Créer mon compte » ouvre l'inscription (e-mail et mot de passe) ; « Ravie de vous revoir » est l'écran de connexion. L'inscription publique crée toujours un compte entrepreneur (artisane ou artisan) : le rôle financeur ne s'obtient jamais par le formulaire, il est attribué par l'équipe. La session reste ouverte dans l'onglet du navigateur (sessionStorage) ; le bouton en bas du menu, à côté de « Mon compte », déconnecte.

## Le menu de l'espace entrepreneuse
- « Vue d'ensemble » : accueil avec le financement en cours, le passeport de fiabilité et les commandes récentes.
- « Mes commandes » : la liste des projets, le détail de chaque commande, l'offre, les lots et le dépôt des photos.
- « Mon passeport » : les commandes terminées et leurs faits vérifiables.
- « Mon portefeuille » : le suivi en lecture seule des paiements simulés.
- « Historique » : le journal des opérations avec des reçus imprimables.
- « Assistant IA » : ce chat, en français, arabe ou derja, à l'écrit ou à la voix.

## Demander un financement (nouvelle commande)
Le bouton « Financer une commande » ouvre le formulaire « Nouveau projet ». On y saisit la commande : titre, type d'article, quantité, prix unitaire, montant, coût des matières, acheteur et dates. Le coût des matières permet de calculer une offre. Pour aller plus vite, on peut photographier le bon de commande : après un consentement explicite, l'image est lue par l'IA (Gemini) pour pré-remplir les champs, qui restent modifiables. La quantité, le prix, le montant et les dates sont contrôlés. Si la lecture échoue ou si l'on refuse l'envoi, la saisie manuelle reste disponible.

## Accepter l'offre et partager le lien boutique
Dans « Mes commandes », le détail affiche l'offre calculée, ses lots, matières, coût, net, solde et plafond. Pour l'exemple Baya, le coût de financement est de 225 DT et le net de 1 275 DT. L'artisane accepte une version d'offre d'un bouton. Elle génère ensuite un lien d'arboun calculé à envoyer à la boutique, qui l'ouvre sans compte. Créer un nouveau lien révoque les précédents ; un lien expire après 24 heures et ne sert qu'une fois. Après validation du nombre de lots prévu, un lien de réception distinct permet à la boutique de confirmer la livraison.

## Déposer une photo de lot : deux modes
Au dépôt d'une photo (JPG, PNG ou WEBP, 5 Mo maximum) sur le lot actif, l'écran « Choisir le mode de vérification » propose :
- la revue manuelle, sans aucune transmission externe ;
- l'analyse par l'IA (Gemini Flash), seulement après consentement explicite. Un avertissement précise que le niveau gratuit de Gemini peut utiliser les contenus transmis pour améliorer les produits Google.
Dans les deux cas, c'est le financeur qui décide. Si l'analyse est indisponible, la photo reste déposée et examinée à la main.

## Le QR fournisseur, côté artisane
Pour chaque lot dont les matières sont financées, Baya peut générer un QR et le montrer ou l'envoyer au fournisseur. Le fournisseur le scanne, sans compte, et confirme qu'il a livré les matières. Le QR est à usage unique, expire après 24 heures et peut être révoqué. Cette confirmation sert au suivi ; elle ne bloque ni les paiements ni le dépôt des photos.

## Imprimer un reçu ou le passeport
Dans « Historique », chaque opération propose un reçu imprimable, enregistrable en PDF depuis le navigateur ; il rappelle qu'il s'agit d'une opération simulée, pas d'un justificatif bancaire. Le récapitulatif du passeport peut aussi être imprimé ou enregistré en PDF, à l'initiative de l'entrepreneuse ; il n'est ni une note de solvabilité ni une garantie de financement.

## Problèmes courants
- « Lien boutique indisponible » : le lien a expiré (24 h), a déjà servi ou a été révoqué ; il faut en générer un nouveau depuis « Mes commandes ».
- « QR fournisseur indisponible » : même cause ; générer un nouveau QR pour le lot.
- Photo refusée au dépôt : vérifier le format (JPG, PNG, WEBP) et la taille (5 Mo maximum), et qu'un lot est bien actif.
- Rien ne se passe après l'arboun : il faut aussi l'acceptation de l'offre et l'approbation du financeur avant tout versement.
