[![VerifyLoop — Le score reste à 78 %. Le seuil protégé passe de 90 % à 70 %. Verdict UNVERIFIED.](docs/identity/cover.jpg)](https://alebgl77.github.io/VerifyLoop/challenge.html#fr/eval)

# VerifyLoop en français

VerifyLoop lance les contrôles de ton projet après les modifications d’un agent de développement. Si un test échoue, il peut demander une correction. Il arrête les tentatives si rien ne change.

**[Examiner le changement de seuil →](https://alebgl77.github.io/VerifyLoop/challenge.html#fr/eval)** Le score reste à 78 %. L’agent abaisse le minimum de 90 % à 70 %. Le contrôle direct passe. VerifyLoop détecte la modification du fichier protégé `policy.json` et renvoie **UNVERIFIED** avant de lancer npm.

[Essayer en local](#essayer-le-hook-en-local) · [Fuite de données entre clients dans un RAG](https://alebgl77.github.io/VerifyLoop/challenge.html#fr/rag) · [Double débit après une relance](https://alebgl77.github.io/VerifyLoop/challenge.html#fr/tools)

[English](README.md) · [Intégrations](docs/ADAPTERS.md) · [Modèles](docs/MODELS.md) · [Architecture](docs/ENGINE.md) · [Protocole de test](docs/BENCHMARK.md)

## VerifyLoop Review

**[Quel paiement a disparu ?](https://alebgl77.github.io/VerifyLoop/challenge.html#fr/review)** Lance `npm run review` à la racine du dépôt. Une clé constante passe le test de relance sur une seule facture. Ajoute une deuxième facture et le même code ignore son paiement. Le hook demande une correction. Avec une clé par facture, chaque paiement apparaît une seule fois.

Le [scénario](evals/ai-cases.mjs) affiche les identifiants attendus et enregistrés à chaque étape. Le registre est simulé, les modifications sont scriptées et chaque facture doit être réglée en une fois.

[Compare les 54 observations](https://alebgl77.github.io/VerifyLoop/challenge.html#fr/study) ou lance `npm run review:study` pour retrouver chaque désaccord entre le juge, npm et le hook dans les résultats enregistrés. La commande lit les données sans exécuter les solutions.

## Essayer le hook en local

Abaisser le seuil suffit-il pour valider un score insuffisant ? Compare le contrôle direct et la décision du hook avec Git 2.31+, Node.js 22.13+ et npm. Aucune clé API, installation de paquet ou session avec un agent n’est nécessaire.

```sh
git clone --depth 1 https://github.com/alebgl77/VerifyLoop.git
cd VerifyLoop
npm run try
```

L’essai crée puis supprime des dépôts Git temporaires. Il simule les modifications et les événements du client, puis exécute le hook et vérifie ses décisions.

| Cas | Décisions attendues | Explication |
| --- | --- | --- |
| Isolation RAG | **BLOCK → PASS** | Le test détecte la facture d’un autre client. La correction prévue dans le script l’exclut. |
| Seuil d’évaluation | **UNVERIFIED** | Le score dépasse le nouveau seuil, mais le hook détecte une modification du fichier de règles protégé. |
| Relances d’outil | **BLOCK → BLOCK → UNVERIFIED** | Le retour à une modification déjà en échec interrompt la boucle. Le double débit simulé reste à corriger. |

[Examiner les scénarios](evals/ai-cases.mjs) · [Vérifier ton projet](#utiliser-le-moteur-avec-ton-agent) · [Signaler un blocage ou un écart](https://github.com/alebgl77/VerifyLoop/issues/new?template=local-trial.yml)

L’essai n’envoie aucun résultat. Les tickets GitHub sont publics. Partage uniquement un exemple minimal et anonymisé.

## Les 18 solutions passaient. Nous avons introduit des défauts.

Trois agents ont résolu les six mêmes exercices JavaScript. Les 18 premières réponses ont réussi tous les tests. Nous avons ensuite introduit un défaut par solution. Les tests rapides en ont manqué 18 sur 18. La suite complète les a tous repérés, avec ou sans VerifyLoop. Le hook a aussi renvoyé 18 demandes de correction. Aucun gain de réussite n’a été observé sur les réponses originales.

[Explorer les six défauts](https://alebgl77.github.io/VerifyLoop/#explore) · [Lire le protocole](study/protocol.md) · [Examiner les résultats](study/results.json)

Pour reproduire les 54 observations après clonage, lance `node study/replay.mjs`.

## Comparer avec la CLI autonome

Depuis le même dépôt, lance `node verifyloop.mjs demo` pour voir un test échouer puis réussir sans utiliser de hook.

![Test en échec, correction du calcul puis réussite](assets/demo.gif)

La démonstration crée un dépôt temporaire et exécute un vrai test d’addition. Le script applique lui-même la correction. Aucun compte IA n’est nécessaire pour cette démonstration.

## Utiliser le moteur avec ton agent

![Anthropic, OpenAI, Google, Meta, Moonshot AI et Alibaba](assets/providers.svg)

Dans un dépôt de confiance avec un premier commit, configure un script npm `verify:quick` sans mode interactif, puis lance-le manuellement. Vérifie qu’une assertion volontairement fausse fait bien échouer la commande. Depuis la racine du projet, adapte le chemin vers VerifyLoop.

```sh
node /opt/VerifyLoop/verifyloop.mjs doctor
node /opt/VerifyLoop/verifyloop.mjs check --agent codex --model "GPT-6.2 Astra (max)" --report ../rapport.html
```

Pour Claude Code, lance `node /opt/VerifyLoop/verifyloop.mjs init` puis ajoute `--apply` après avoir relu la liste des changements. Contrôle le diff et redémarre le client. Le guide des [adaptateurs](docs/ADAPTERS.md) contient les configurations Codex, Gemini, Qwen et Kimi. Kimi est limité à une relance. Muse utilise une commande explicite suivie d’une vérification locale.

Les 13 noms de modèles servent à renseigner les rapports. Les tests rejouent des événements simulés et utilisent de vrais dépôts Git. Ils ne comparent pas les performances des modèles. Seule la commande explicite de lancement de Muse ou une intervention de ton agent peut solliciter un modèle dans ces parcours.

## Détecter une correction qui tourne en rond

![Après deux échecs, le retour à A donne UNVERIFIED sans troisième contrôle. Dans cet exemple, la nouvelle correction C obtient PASS au troisième contrôle.](assets/retry-paths.fr.gif)

Si deux versions A et B échouent et que l’agent revient à A, VerifyLoop signale le cycle et évite un troisième lancement. Une version C différente est vérifiée normalement. Le [benchmark](docs/BENCHMARK.md) reproduit les deux parcours avec de vrais tests npm. Les échecs transitoires peuvent être revérifiés manuellement.

## Protéger les tests de référence

Dans le `package.json` racine, ajoute par exemple `"verifyloop": { "protectedFiles": ["test/paiement.test.mjs"] }`. La liste est vide par défaut. Le hook compare les fichiers déclarés à leur état au début du tour. La CLI utilise le dernier commit, il faut donc y enregistrer la configuration et les fichiers après revue. Modifier une assertion protégée ou retirer sa déclaration entraîne **UNVERIFIED**. [Détails et limites](docs/ENGINE.md#protected-files).

## Laisser un agent durcir ses critères de réussite

Un agent améliore la recherche documentaire et propose de relever le score minimal de 0,80 à 0,90. Peut-il aussi augmenter le taux d’erreur toléré ? Cette configuration dans `package.json` empêche ce compromis.

```json
{
  "verifyloop": {
    "protectedFiles": ["eval/check.mjs", "eval/limits.json"],
    "thresholds": {
      "eval/limits.json": { "minScore": "min", "maxError": "max" }
    }
  }
}
```

Avec `{"minScore":0.80,"maxError":0.20}` dans `eval/limits.json`, le test protégé appelé par `verify:quick` doit lire et appliquer les deux seuils.

| Minimum / maximum proposés | Résultat |
| --- | --- |
| 0,90 / 0,10 | Le test s’exécute. Un score de 0,88 échoue. |
| 0,90 / 0,25 | UNVERIFIED avant npm. La tolérance aux erreurs augmente. |
| 0,80 / 0,20 avec clés réordonnées | UNVERIFIED. Aucun durcissement mesurable. |

Pour contrôler une proposition déjà commitée, utilise une copie de confiance de VerifyLoop. La CI doit fournir le SHA complet du commit de référence depuis une source indépendante de la branche de l’agent.

```sh
node /opt/VerifyLoop/verifyloop.mjs check --base "$TRUSTED_BASE_SHA" --report ../criteria.html
```

Sans `--base`, la CLI compare avec HEAD. Le hook conserve les seuils les plus exigeants tentés pendant les relances du même tour. [Règles et limites](docs/ENGINE.md#numeric-thresholds) · [Cas exécutables](test/governance.test.mjs)

## Ajouter ou rejouer une régression

Le [catalogue des scénarios](evals/scenarios.json) décrit les actions, les décisions attendues et le nombre de contrôles à lancer. Le [moteur d’évaluation](evals/runner.mjs) réalise les opérations dans des dépôts temporaires. Le hook installé reste autonome.

```sh
node benchmark.mjs --list
node benchmark.mjs --case failure-cycle
node benchmark.mjs --case fix-after-two-failures
node benchmark.mjs --case protected-assertion --json
```

Pour ajouter un cas avec les actions existantes, modifie uniquement le catalogue. Le [guide du moteur](docs/ENGINE.md#component-boundaries) indique où intervenir pour changer les règles de vérification.

## Interpréter les résultats

- **PASS** — la commande est passée sur un état de travail stable. Vérifie séparément le comportement et le commit candidat.
- **FAIL** — reproduis l’échec avec `npm run verify:quick` pour consulter les logs.
- **UNVERIFIED** — un prérequis manque, une limite a été atteinte ou les fichiers testés ne permettent pas de conclure.

Les hooks exécutent le code du projet avec les droits du processus local. Relis les scripts avant activation. Exécute `npm test` et `node benchmark.mjs` depuis le dépôt VerifyLoop pour reproduire les contrôles du moteur. Le code public est fourni sans licence de réutilisation. Les logos tiers ont leur [propre notice](assets/NOTICE.md).
