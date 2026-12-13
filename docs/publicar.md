# Publicar uma versão

As versões saem por **tag**. Enviar `vX.Y.Z` para o GitHub faz isto, sem token
nenhum:
1. corre os testes em Linux e Windows, com o Node 22 e o 24;
2. confirma que a tag bate com o `version` do `package.json`;
3. publica no npm por **trusted publishing**, com proveniência;
4. cria a release no GitHub com a secção da versão no `CHANGELOG.md`.

Se a versão já estiver no npm, o passo 3 é saltado e a release é criada na mesma.

## Versão nova

```powershell
# 1. package.json: "version": "0.7.0"; CHANGELOG.md: secção "## 0.7.0 — AAAA-MM-DD"
npm.cmd test
git add -A
git commit -m "0.7.0 - resumo"
git push origin main

# 2. a tag publica
git tag v0.7.0
git push origin v0.7.0
```

O progresso vê-se em **Actions** no GitHub. Se os testes falharem, nada é publicado:
- corrige e faz um commit novo;
- apaga a tag (`git tag -d v0.7.0` e `git push origin :refs/tags/v0.7.0`);
- volta a criá-la.

## Configuração única no npm (trusted publishing)

No npmjs.com, em **faststunt → Settings → Trusted publishing → GitHub Actions**:

| Campo | Valor |
|---|---|
| Organization or user | `hardjunior` |
| Repository | `faststunt` |
| Workflow filename | `publicar.yml` |
| Environment name | `npm` |

Depois da primeira publicação feita pelo GitHub Actions:
1. em **Settings → Publishing access**, escolhe «Require two-factor authentication and
   disallow tokens»;
2. revoga o token antigo em **Access Tokens** e apaga a linha `token_npm` do `.env`.

Daí em diante só o workflow consegue publicar.

Cada versão publicada fica em **Staged Packages** no npmjs.com até a aprovares; só
então passa a `latest`.

### Se a publicação der 404

`404 Not Found - PUT https://registry.npmjs.org/faststunt` quer dizer que o npm não
aceitou a identidade do workflow e não encontrou nenhum trusted publisher do pacote
que lhe corresponda. Confere em **npmjs.com/package/faststunt/access** que o registo
está guardado e que os quatro campos batem letra a letra com a tabela acima (sem
espaços, sem `hardjunior/` no repositório, sem `.github/workflows/` no ficheiro).
Depois basta voltar a correr o trabalho que falhou: `gh run rerun <id> --failed`.

O ambiente `npm` no GitHub (**Settings → Environments**) também aceita
**Required reviewers**. Com isso, cada publicação espera por um clique teu.

## Testes em cada push

O `testes.yml` corre os mesmos testes em cada push para `main` e em cada pull
request. Os testes de paridade com o `extract_php.py` ficam saltados na CI, porque
precisam de `FASTSTUNT_PARIDADE` e de Python.
