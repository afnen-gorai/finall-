# Aide à la revue Arboun

`review-assistant.js` produit des repères explicables pour le rôle financeur : date de livraison, montant d’arboun déclaré, refus antérieurs de la commande et disponibilité d’un historique terminé.

Il s’agit de règles déterministes de démonstration, pas d’un modèle d’apprentissage automatique ou génératif. Elles ne calculent pas un score de crédit et ne prennent aucune décision de financement. Le financeur doit examiner les pièces et décider. Les règles n’utilisent ni le genre, ni l’adresse, ni l’e-mail comme variables de décision.

Tests :

```bash
node --test ai/review-assistant.test.js
```
