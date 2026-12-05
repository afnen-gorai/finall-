# L'espace financeur (institution)

## Qui est le financeur ?
Le financeur représente l'institution agréée qui prête et porte le risque. Dans l'application, c'est un compte au rôle « finance ». Ce rôle n'est jamais proposé à l'inscription : l'équipe l'attribue manuellement dans la base de données à un compte désigné. Le financeur décide seul ; l'IA et les scores ne sont que des aides.

## Dossiers et preuves
La page « Dossiers et preuves » (« Approuvez les dossiers avant tout décaissement, puis examinez les preuves de production ») regroupe deux tâches :
1. Approuver un dossier de financement : c'est la troisième condition du démarrage, avec l'offre acceptée par l'artisane et l'arboun bloqué par la boutique.
2. Examiner les preuves de production : la file de revue montre chaque photo en attente avec sa commande et son numéro de lot (par exemple « LOT 1/4 » pour l'offre Baya).
Quand rien n'attend, la page affiche « Aucune preuve en attente ».

## Approuver ou refuser un lot
Le financeur télécharge la photo, lit les repères, puis approuve ou refuse l'étape avec un commentaire. L'approbation est enregistrée dans une transaction et déclenche les montants par lot de l'offre acceptée ; aucune matière n'est libérée après le dernier lot. Pour l'offre Baya, la rémunération par lot est de 150 DT et les matières suivantes de 750 DT. Un refus exige un motif précis ; l'artisane peut alors déposer une nouvelle photo du même lot. Chaque décision est rattachée au compte du financeur.

## Les aides à la revue
- « Aide à la revue · règles transparentes » : des repères factuels (date de livraison, montant d'arboun déclaré, refus antérieurs, historique terminé disponible). Ce sont des règles déterministes, pas un modèle d'IA ; elles n'utilisent ni le genre, ni l'adresse, ni l'e-mail.
- « Analyse d'image · suggestion uniquement » : si l'artisane a consenti, le résultat de Gemini (articles comptés, correspondance, confiance) et une suggestion indicative. Un écart de plus de deux articles envoie la photo en revue manuelle ; la correspondance déclarée et une confiance d'au moins 0,7 sont aussi nécessaires pour une suggestion favorable. En cas de panne, un bouton permet de relancer l'analyse.
- Doublon possible : chaque photo a une empreinte SHA-256 ; une empreinte déjà vue est signalée, sans bloquer ni influencer la décision.
- Les deux scores explicables (acheteur et livraison) et les plafonds d'exposition.

## Historique financier
Pour le financeur, « Historique » devient « Historique financier » : il voit l'ensemble du journal des opérations simulées de toutes les commandes, alors qu'une entrepreneuse ne voit que les siennes. Chaque ligne indique l'identifiant, la date, la commande, le montant, le type, le statut (« bloqué en séquestre », « confirmé », « libéré ») et la contrepartie, avec un reçu imprimable.
