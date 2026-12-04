![VerifyLoop](assets/overview.svg)

# VerifyLoop en français

[English](README.md) · [Intégrations](docs/ADAPTERS.md) · [Modèles](docs/MODELS.md) · [Architecture](docs/ENGINE.md) · [Protocole de test](docs/BENCHMARK.md)

VerifyLoop lance les contrôles de ton projet après les modifications d’un agent de développement. Si un test échoue et que l’agent n’a rien changé, le moteur évite de relancer indéfiniment la même commande.

## Essai local

Avec Git 2.31+, Node.js 22.13+ et npm, lance ces trois commandes.

```sh
git clone https://github.com/alebgl77/VerifyLoop.git
cd VerifyLoop
node verifyloop.mjs demo
```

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

## Interpréter les résultats

- **PASS** — la commande est passée sur un état de travail stable. Vérifie séparément le comportement et le commit candidat.
- **FAIL** — reproduis l’échec avec `npm run verify:quick` pour consulter les logs.
- **UNVERIFIED** — un prérequis manque, une limite a été atteinte ou les fichiers testés ne permettent pas de conclure.

Les hooks exécutent le code du projet avec les droits du processus local. Relis les scripts avant activation. Exécute `npm test` et `node benchmark.mjs` depuis le dépôt VerifyLoop pour reproduire les contrôles du moteur. Le code public est fourni sans licence de réutilisation. Les logos tiers ont leur [propre notice](assets/NOTICE.md).
