# Preuves de production et photos des lots

## Déposer la photo d'un lot
Pour chaque lot terminé, Baya dépose une photo dans « Mes commandes » sur le lot actif. Formats acceptés : JPG, PNG ou WEBP, 5 Mo maximum. La photo est stockée de façon privée ; seul le propriétaire de la commande et le financeur peuvent la télécharger.
Le dépôt d'une photo ne déclenche aucun paiement à lui seul : c'est la validation du financeur qui déclenche le versement du lot.

## Analyse par l'IA (vision)
Au dépôt, Baya choisit entre une revue manuelle sans transmission externe, ou une analyse par l'IA (Gemini) après consentement explicite. L'IA compte les articles et compare au nombre attendu du lot (25 sacs, pas 100). Le financeur voit le résultat comme une suggestion indicative, mais décide seul.
Un écart de plus de 2 articles envoie le lot en validation manuelle. Si l'IA est indisponible, la preuve reste disponible pour un examen manuel.

## Anti-doublon
Chaque photo est identifiée par son empreinte SHA-256. Une photo déjà rencontrée est signalée au financeur comme doublon possible, sans bloquer ni décider à sa place. L'empreinte prouve qu'une photo est unique, pas que les articles appartiennent à cette commande.

## Lot refusé
Si le financeur refuse un lot, il doit indiquer un motif. Baya voit le motif et peut soumettre une nouvelle photo du même lot.

## Le QR fournisseur
Pour chaque lot dont les matières ont été financées, Baya peut générer un QR Code à montrer au fournisseur. Le fournisseur le scanne et confirme, sans compte, avoir livré les matières à Baya. Le QR est à usage unique, expire après 24 heures et peut être révoqué. Cette confirmation sert au suivi : elle ne modifie ni ne bloque les paiements ou le dépôt des photos.
