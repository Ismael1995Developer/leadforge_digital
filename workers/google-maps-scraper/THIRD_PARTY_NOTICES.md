# Avisos de terceiros

`scraper.py` deste diretório é adaptado de
[Google-Maps-Lead-Scraper-Pro](https://github.com/parnika-sa/Google-Maps-Lead-Scraper-Pro)
(arquivo original `maps_scraper.py`), licenciado sob MIT. `app.py` (servidor
Flask com `debug=True` e porta pública) do projeto original **não foi
reaproveitado** — este worker não expõe nenhum servidor HTTP, só faz
requisições de saída para a API interna do LeadForge.

O aviso de copyright e a licença abaixo são reproduzidos na íntegra,
conforme exigido pelos termos da licença MIT ("The above copyright notice
and this permission notice shall be included in all copies or substantial
portions of the Software").

---

MIT License

Copyright (c) 2026 Ankit Maurya

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

---

## O que mudou em relação ao original

Ver o cabeçalho de `scraper.py` para o detalhamento técnico. Em resumo:
sem CLI/Flask, sem I/O de arquivo local (CSV/JSON/checkpoint/log
compartilhado), bloqueio de SSRF antes de navegar a sites de terceiro, e
progresso/cancelamento por callback em vez de checkpoint em disco — mudanças
necessárias para rodar como worker interno multi-tenant do LeadForge, não
correções ao projeto original.
