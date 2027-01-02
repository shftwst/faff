# Changelog

## [0.50.0](https://github.com/shftwst/faff/compare/faff--v0.49.0...faff--v0.50.0) (2027-01-02)


### Features

* **evidence:** add Commissaire's decision and required-decision records to the v0.4 schemas ([#1705](https://github.com/shftwst/faff/issues/1705)) ([4bdcfe5](https://github.com/shftwst/faff/commit/4bdcfe5f648252fcb5521c74938576c5ecc87888))
* **evidence:** add the schemas for an unmet acceptance criterion's exception and its ratification ([#1728](https://github.com/shftwst/faff/issues/1728)) ([ff65d10](https://github.com/shftwst/faff/commit/ff65d1079ecf1183298f41031f974932e53a1bec))
* **evidence:** describe a build's answers to open questions and its decisions outside the criteria ([#1730](https://github.com/shftwst/faff/issues/1730)) ([34f190d](https://github.com/shftwst/faff/commit/34f190d310fa23570d205d0704adcc50fea596bc))
* **graft:** record an acceptance criterion a build cannot meet as an exception ([#1735](https://github.com/shftwst/faff/issues/1735)) ([0b04bfb](https://github.com/shftwst/faff/commit/0b04bfb207c799c2be979de0b3c0ee89e0fa9876))
* **holdout:** say at the offer when no test environment can be stood up ([#1724](https://github.com/shftwst/faff/issues/1724)) ([f151d6f](https://github.com/shftwst/faff/commit/f151d6f76256094f1cb457f7443de125662ae620))
* **prd:** require a stable [ac-N] id on every acceptance criterion in a requirements document ([#1740](https://github.com/shftwst/faff/issues/1740)) ([5e949d3](https://github.com/shftwst/faff/commit/5e949d317bdb8c514b8443eedeb26e38ab8fab47))
* **review:** record which provider and model gave a code review's second opinion ([#1718](https://github.com/shftwst/faff/issues/1718)) ([2021701](https://github.com/shftwst/faff/commit/2021701b525c6633502f94a58d2c98618e420b32))
* **review:** refuse a review pass with an open finding or a serious risk only the builder accepted ([#1699](https://github.com/shftwst/faff/issues/1699)) ([67e1d56](https://github.com/shftwst/faff/commit/67e1d5614559cf174928ef76f934bcc1db25fc5a))
* **spec-review:** read a reviewer's answer when it is not in the exact format asked for ([#1729](https://github.com/shftwst/faff/issues/1729)) ([c17a56b](https://github.com/shftwst/faff/commit/c17a56b40c646dfc2801e2b69c49acd8d07968ae))


### Bug Fixes

* **build:** stop committing the TypeScript build manifest ([#1745](https://github.com/shftwst/faff/issues/1745)) ([7c54268](https://github.com/shftwst/faff/commit/7c54268fc799b75a51704c721932b7106f635e2d))
* **evidence:** read an anchor's tool evidence under the anchored issue's name ([#1704](https://github.com/shftwst/faff/issues/1704)) ([3e54084](https://github.com/shftwst/faff/commit/3e54084b7dffeae9fd8d563be15d371b3e1da3c8))
* **governance-check:** pass values to the CI actions' shell scripts through env, never as pasted text ([#1741](https://github.com/shftwst/faff/issues/1741)) ([0da233e](https://github.com/shftwst/faff/commit/0da233e931db266740662959c54944cee15f9e99))
* **governance-check:** read the pull request body for criteria about the description ([#1734](https://github.com/shftwst/faff/issues/1734)) ([371162a](https://github.com/shftwst/faff/commit/371162aeeb5c3857c61f1b60f2b068f0b45ab19d))
* **merge-gate:** check the run's records before recording an already-merged branch ([#1721](https://github.com/shftwst/faff/issues/1721)) ([f55fdd0](https://github.com/shftwst/faff/commit/f55fdd0ab17f92547bd6d3c3a021caa213bed9fe))
* **merge-gate:** print the branch protection text line and the git-only merge flag rejection ([#1737](https://github.com/shftwst/faff/issues/1737)) ([f986151](https://github.com/shftwst/faff/commit/f986151ee91897b5a79c97fe60d9ab4a65e8ac77))
* **merge-gate:** refuse an anchor inherited from the base branch and never replace another change's merge record ([#1725](https://github.com/shftwst/faff/issues/1725)) ([27bde80](https://github.com/shftwst/faff/commit/27bde8032efc252afd5552ca10439a6783fb394d))
* **pr-open:** refuse a review pass that carries no record of its rounds ([#1743](https://github.com/shftwst/faff/issues/1743)) ([14b5f72](https://github.com/shftwst/faff/commit/14b5f72d73d79caec1e71f72c13a3ba7e207339c))
* **prep:** record whether an earlier spec review still covers a restaged spec ([#1726](https://github.com/shftwst/faff/issues/1726)) ([a625c91](https://github.com/shftwst/faff/commit/a625c91917af26592fd1a26a87eeb6031c5f9dea))
* **schema:** enforce propertyNames and uniqueItems in both validator copies ([#1723](https://github.com/shftwst/faff/issues/1723)) ([8fc8430](https://github.com/shftwst/faff/commit/8fc8430c87b0291d0a9642e3c3c0730cb491d43d))
* **schema:** print document keys escaped in both validator copies ([#1731](https://github.com/shftwst/faff/issues/1731)) ([f9e96a4](https://github.com/shftwst/faff/commit/f9e96a42a73b104524afd43692694eb46e6a13ce))
* **sentry:** age only the running member of a chain and skip verified returns ([#1739](https://github.com/shftwst/faff/issues/1739)) ([564164a](https://github.com/shftwst/faff/commit/564164a3774ef380c7dad3d4a9eaa0d0c5796982))
* **spec-review:** count a lens as new only when it has not objected earlier in the review window ([#1742](https://github.com/shftwst/faff/issues/1742)) ([a035b4a](https://github.com/shftwst/faff/commit/a035b4a900a0ac7fabec109ac56dcf48196413e5))
* **spec-review:** keep a review across a paths-only refresh only when git recorded the move ([#1732](https://github.com/shftwst/faff/issues/1732)) ([0c481cd](https://github.com/shftwst/faff/commit/0c481cdb5d603350f88cf913adf6b0b909ab2e74))
* **spec-review:** post review evidence too long for one tracker comment in checked parts ([#1736](https://github.com/shftwst/faff/issues/1736)) ([79ae1af](https://github.com/shftwst/faff/commit/79ae1af9eb7aed36f50bea266c20e41350cce6cd))

## [0.49.0](https://github.com/shftwst/faff/compare/faff--v0.48.1...faff--v0.49.0) (2026-12-30)


### Features

* **config:** use factory skills for unconfigured delivery slots ([#1585](https://github.com/shftwst/faff/issues/1585)) ([5b0c427](https://github.com/shftwst/faff/commit/5b0c4278c221a6274a35d6850235e8bfe505003d))
* **evidence:** add the review acceptance record and its stamp event to the v0.4 schemas ([#1690](https://github.com/shftwst/faff/issues/1690)) ([cf692e6](https://github.com/shftwst/faff/commit/cf692e645ba4774bb2e034c61ccf940865612470))


### Bug Fixes

* **budget:** refresh the model price tables and add the Codex rows ([#1698](https://github.com/shftwst/faff/issues/1698)) ([6e23a15](https://github.com/shftwst/faff/commit/6e23a15a7446392edbc31b1e37793ee7edc1996a))
* **closeout:** budget foreground checks and bracket owner liveness ([#1490](https://github.com/shftwst/faff/issues/1490)) ([4bc7ddf](https://github.com/shftwst/faff/commit/4bc7ddf817ad92328998fb54fe02dd5d1f2a15d0))
* **config:** recognise the prep and claim_ttl_hours settings ([#1683](https://github.com/shftwst/faff/issues/1683)) ([da3c933](https://github.com/shftwst/faff/commit/da3c933832ea597a909cb8618f710ff528bd6d07))
* **dispatch:** refuse unfinished tracker checkpoints before merge ([#1590](https://github.com/shftwst/faff/issues/1590)) ([95589bd](https://github.com/shftwst/faff/commit/95589bdfa44c763f2db2a3d49c9d10a4e84311a9))
* **eval:** measure cache gaps within the same worker and model ([#1375](https://github.com/shftwst/faff/issues/1375)) ([8d49c61](https://github.com/shftwst/faff/commit/8d49c61409519f5842bbbdee90640f10f5ab9abd))
* **evidence:** count resolved review findings from their final dispositions ([#1605](https://github.com/shftwst/faff/issues/1605)) ([4c0c14f](https://github.com/shftwst/faff/commit/4c0c14f3e7d1dbd42ccb8ab88b828c02aca57520))
* **evidence:** match the review acceptance record's text patterns in linear time ([#1695](https://github.com/shftwst/faff/issues/1695)) ([57b1c4d](https://github.com/shftwst/faff/commit/57b1c4dc6649cdc3ad60dc04f19bf1e4e8964e17))
* **FAFF-1518:** show methodology findings by the resolved lens, not the config file ([#1679](https://github.com/shftwst/faff/issues/1679)) ([2e7e901](https://github.com/shftwst/faff/commit/2e7e90174e0ad1c3c769e73cd5b3e9afbd7662bb))
* **graft:** flag a missing readiness block before claiming the issue ([#1643](https://github.com/shftwst/faff/issues/1643)) ([19ada65](https://github.com/shftwst/faff/commit/19ada650f848c2f7e4780d76214da497aa06bddc))
* **graft:** flag captures missing an approval line before the claim ([#1610](https://github.com/shftwst/faff/issues/1610)) ([aa83119](https://github.com/shftwst/faff/commit/aa83119abe03a2d95fce0a7306b5bbfe66cbca43))
* **graft:** follow one worktree policy at entry ([#1595](https://github.com/shftwst/faff/issues/1595)) ([e608c82](https://github.com/shftwst/faff/commit/e608c828fe805120cbaef085cac6bf95cbf9d279))
* **graft:** refresh the tracker thread at the terminal verdict ([#1593](https://github.com/shftwst/faff/issues/1593)) ([cde190e](https://github.com/shftwst/faff/commit/cde190e6e5633bff7929fe49b488454888f21f8a))
* **kernel:** consume holdout results at delivery without re-provisioning ([#1559](https://github.com/shftwst/faff/issues/1559)) ([35f879d](https://github.com/shftwst/faff/commit/35f879dbfa759d943ef6820e9cf1b63283597a30))
* **kernel:** distinguish isolation probes from preflight decisions ([#1594](https://github.com/shftwst/faff/issues/1594)) ([4d93997](https://github.com/shftwst/faff/commit/4d93997db034e26c9e7842a04f0f20b1437f8a8c))
* **land:** plan ADR and PRDR repairs against the live target ([#1597](https://github.com/shftwst/faff/issues/1597)) ([9f5c243](https://github.com/shftwst/faff/commit/9f5c2434f65c50a409076d8b524119aae812efa7))
* **merge-gate:** read the unattended declaration committed on the base branch ([#1671](https://github.com/shftwst/faff/issues/1671)) ([4f6c755](https://github.com/shftwst/faff/commit/4f6c75561078c2bd9d9f801ed6e8bb0c1c0c1cf7))
* **prep:** preserve the tracker description through JSON decoding ([#1641](https://github.com/shftwst/faff/issues/1641)) ([14d5cc6](https://github.com/shftwst/faff/commit/14d5cc6caf3107415c316dce269eb617f2440206))
* **prep:** recover reviewed attachments without repeating the initial stage ([#1656](https://github.com/shftwst/faff/issues/1656)) ([1daffcf](https://github.com/shftwst/faff/commit/1daffcf84290f94e8d3c23e44b2e6a72714f53f0))
* **prep:** show a spec readiness fence that stages verbatim ([#1552](https://github.com/shftwst/faff/issues/1552)) ([fdc0a12](https://github.com/shftwst/faff/commit/fdc0a129f7b21ee8d908940f7d89a8affbfebcac))
* **prep:** verify reviewed post receipts and protect pending evidence ([#1640](https://github.com/shftwst/faff/issues/1640)) ([9149402](https://github.com/shftwst/faff/commit/91494024b753915eed6464d5bd8e43d7b25e9590))
* **pr:** verify the final review or judge decision before publication ([#1613](https://github.com/shftwst/faff/issues/1613)) ([0e864db](https://github.com/shftwst/faff/commit/0e864dbc98ad7769df4fbb992dcb5c7579fd202a))
* **scope:** keep automation approval human-owned when filing follow-ups ([#1607](https://github.com/shftwst/faff/issues/1607)) ([b209661](https://github.com/shftwst/faff/commit/b20966159a1c26ca0c33f2fdacbd37c372779835))
* **sentry:** retain effect sources in checkpoint and trip events ([#1649](https://github.com/shftwst/faff/issues/1649)) ([a4df163](https://github.com/shftwst/faff/commit/a4df163ecb5b9c64dd8d0bf7721ddb652da2427a))
* **stack:** plan later waves from open parents and suppress inactive handoffs ([#1586](https://github.com/shftwst/faff/issues/1586)) ([9c8d801](https://github.com/shftwst/faff/commit/9c8d801d4a175d1dde8e8da4041a3730c89f20ab))
* **summary:** recover pre-admission route-outs from the ledger ([#1571](https://github.com/shftwst/faff/issues/1571)) ([2cb306d](https://github.com/shftwst/faff/commit/2cb306dac76e806eae615b467e2ccdf1875d03b7))
* **tidy:** keep the calling run in charge of methodology dispatch ([#1564](https://github.com/shftwst/faff/issues/1564)) ([06d95ff](https://github.com/shftwst/faff/commit/06d95ff6b8380fb1918a40feb0d5b478c6262b4e))
* **tidy:** record acknowledged discoveries for the current run ([#1574](https://github.com/shftwst/faff/issues/1574)) ([f675a3f](https://github.com/shftwst/faff/commit/f675a3ff6ceaed7d07d00229ac0bab79d3b16c3c))


### Performance Improvements

* **beep-boop:** capture tooling defects with one local CLI call ([#1642](https://github.com/shftwst/faff/issues/1642)) ([bebff54](https://github.com/shftwst/faff/commit/bebff549c8073e7475867811280034315791962e))
* **beep-boop:** condense build-only and prep-only phase rules ([#1521](https://github.com/shftwst/faff/issues/1521)) ([01c46e9](https://github.com/shftwst/faff/commit/01c46e97385423915e824a5015cc48f57eba0bc6))
* **beep-boop:** condense dispatch and run-end invariants ([#1500](https://github.com/shftwst/faff/issues/1500)) ([b8bd6de](https://github.com/shftwst/faff/commit/b8bd6de81ad002d1e9e8b2daa8bdc4b988984d53))
* **beep-boop:** condense holdout custody and join writer and receipt ([#1511](https://github.com/shftwst/faff/issues/1511)) ([c4620a4](https://github.com/shftwst/faff/commit/c4620a4f9ce514831358a979c2a9eeacbd89ae0c))
* **beep-boop:** group independent live admission reads by gate ([#1572](https://github.com/shftwst/faff/issues/1572)) ([a375045](https://github.com/shftwst/faff/commit/a375045a41e9a322af94ac9e6509b499af816d8b))
* **beep-boop:** shorten budget and checkpoint instructions ([#1505](https://github.com/shftwst/faff/issues/1505)) ([d6461c7](https://github.com/shftwst/faff/commit/d6461c712858928f696e9e4b3d69c8135f575cc3))
* **dispatch:** accept an explicit stdin marker for worker verification ([#1654](https://github.com/shftwst/faff/issues/1654)) ([229bce8](https://github.com/shftwst/faff/commit/229bce83e77cd90c641ef0ef7e634d3ec3a28b79))
* **dispatch:** record a reconciled outcome and metering in one ledger write ([#1562](https://github.com/shftwst/faff/issues/1562)) ([e1dd87c](https://github.com/shftwst/faff/commit/e1dd87c4ba8248a0cceae340a09b440e69b32729))
* **dispatch:** shorten the custody chain and make manifest handling explicit ([#1557](https://github.com/shftwst/faff/issues/1557)) ([b0d6844](https://github.com/shftwst/faff/commit/b0d684484181ef6d7766f75e19dbbf52f94259b5))
* **dispatch:** verify run and member custody together before merging ([#1555](https://github.com/shftwst/faff/issues/1555)) ([142cbf4](https://github.com/shftwst/faff/commit/142cbf4d48633db230a1a54d716f8b8f38380fe1))
* **graft:** chain the build checkpoint after verified grades ([#1582](https://github.com/shftwst/faff/issues/1582)) ([42b59c5](https://github.com/shftwst/faff/commit/42b59c501db3d43a9ca623effe0621cc6029bfdf))
* **graft:** consolidate acceptance verification and suite reuse ([#1546](https://github.com/shftwst/faff/issues/1546)) ([854262b](https://github.com/shftwst/faff/commit/854262b0ba627ba2bffa9de5477b8cd506d70382))
* **graft:** keep dispatcher procedures out of build worker context ([#1560](https://github.com/shftwst/faff/issues/1560)) ([7c61d7d](https://github.com/shftwst/faff/commit/7c61d7d12734509ac21919801ed27d7b17be955b))
* **graft:** keep each visible task to the required fields ([#1616](https://github.com/shftwst/faff/issues/1616)) ([23ae225](https://github.com/shftwst/faff/commit/23ae225c1dc0da23ac16e265f42dafff70281141))
* **graft:** pipe live admission facts directly to the gate ([#1541](https://github.com/shftwst/faff/issues/1541)) ([f1ca926](https://github.com/shftwst/faff/commit/f1ca926770e2cf28e9552213a09f7eab3e701242))
* **graft:** record build discoveries and priority in one call ([#1645](https://github.com/shftwst/faff/issues/1645)) ([7aceb13](https://github.com/shftwst/faff/commit/7aceb1339d48af155eaff72b69e0dcc14af94907))
* **graft:** reuse a confirmed copy of the selected live spec ([#1569](https://github.com/shftwst/faff/issues/1569)) ([267ebfa](https://github.com/shftwst/faff/commit/267ebfaae11dafe9506968baaaa427cbe2233776))
* **graft:** select the ADR source with the spec commit ([#1535](https://github.com/shftwst/faff/issues/1535)) ([ab997ef](https://github.com/shftwst/faff/commit/ab997ef18beb26f78e306442eb411d947ef11179))
* **graft:** select the current spec before copying it once ([#1638](https://github.com/shftwst/faff/issues/1638)) ([41a3f8e](https://github.com/shftwst/faff/commit/41a3f8ed91e7a743c16a56b8fdc9d209edfaa4bb))
* **kernel:** clarify dispatch evidence ownership in less space ([#1556](https://github.com/shftwst/faff/issues/1556)) ([1eaed02](https://github.com/shftwst/faff/commit/1eaed02376084d7bfa7b6f43272c3dd50c908548))
* **kernel:** share the producer rules with standalone skills ([#1617](https://github.com/shftwst/faff/issues/1617)) ([e46b16a](https://github.com/shftwst/faff/commit/e46b16aa2029769855357b874c42873f570b266b))
* **kernel:** shorten command-source guidance and retain the ownership check ([#1591](https://github.com/shftwst/faff/issues/1591)) ([5f94ab2](https://github.com/shftwst/faff/commit/5f94ab2d97cc84d01694cc747e3d4a662eb82a23))
* **kernel:** shorten the shared slot directory ([#1570](https://github.com/shftwst/faff/issues/1570)) ([321b932](https://github.com/shftwst/faff/commit/321b932ead95478e6aa111f0690cff5642cdee15))
* **land:** reuse a single PR observation in the autonomous loop ([#1598](https://github.com/shftwst/faff/issues/1598)) ([b3c8e39](https://github.com/shftwst/faff/commit/b3c8e3904be2156b8dcd5084eca0c9efbf56fc37))
* **prep:** close and record ordinary review returns together ([#1517](https://github.com/shftwst/faff/issues/1517)) ([639deea](https://github.com/shftwst/faff/commit/639deea5beec3e5e6d7ad651dec228df13dbfbc4))
* **prep:** derive queue blocking from the observed prerequisites ([#1639](https://github.com/shftwst/faff/issues/1639)) ([a1acce1](https://github.com/shftwst/faff/commit/a1acce1f4b42aed9637a20b353ff59312eea5228))
* **review:** shorten comment selection and preserve human edits ([#1634](https://github.com/shftwst/faff/issues/1634)) ([e1d4bae](https://github.com/shftwst/faff/commit/e1d4bae1d2132aa865a05bc2d0e5246f2ed34635))
* **ship:** chain built-in closeout only after confirmed shipment ([#1568](https://github.com/shftwst/faff/issues/1568)) ([18da219](https://github.com/shftwst/faff/commit/18da219784ccda4718f2ebbdb2497ec76e450d6d))
* **skills:** shorten shared gateway and lane instructions ([#1588](https://github.com/shftwst/faff/issues/1588)) ([7923522](https://github.com/shftwst/faff/commit/7923522b4f540f95119e3cb0b8777747fa64e397))
* **spec-review:** avoid repeating verdict findings in the prep handoff ([#1548](https://github.com/shftwst/faff/issues/1548)) ([1416ca3](https://github.com/shftwst/faff/commit/1416ca374963b98bb0e8bcc8f0f103457ec3ac3b))
* **spec-review:** forward supplied anchors without recomputing slugs ([#1539](https://github.com/shftwst/faff/issues/1539)) ([51095b8](https://github.com/shftwst/faff/commit/51095b81561e0ba2abd0c2bed5c52d223b6913ba))
* **spec-review:** shorten repeated refuter instructions ([#1501](https://github.com/shftwst/faff/issues/1501)) ([bcc7e7c](https://github.com/shftwst/faff/commit/bcc7e7c078965a913c3443047c0b94150bc8fa21))
* **spec-review:** shorten single-pass verdict and selection rules ([#1506](https://github.com/shftwst/faff/issues/1506)) ([8cd268b](https://github.com/shftwst/faff/commit/8cd268bc0a942b3c8f66c2da3a6744e5644824f5))
* **spec:** fence readiness JSON and leave the delegated check to prep ([#1657](https://github.com/shftwst/faff/issues/1657)) ([6a990a1](https://github.com/shftwst/faff/commit/6a990a1c5a3d922adc73f6ac62eb0775c3838a75))
* **tracker:** keep the approved spec once on a matching review page ([#1565](https://github.com/shftwst/faff/issues/1565)) ([5ee4a74](https://github.com/shftwst/faff/commit/5ee4a7474cdfa8f7c00b691d7b04d7d01feb540e))
* **tracker:** replace verified pending spec echoes with receipts ([#1554](https://github.com/shftwst/faff/issues/1554)) ([d6eda15](https://github.com/shftwst/faff/commit/d6eda15ae4b1f05b4dbaccb0d286840ec702a987))

## [0.48.1](https://github.com/shftwst/faff/compare/faff--v0.48.0...faff--v0.48.1) (2026-12-25)


### Bug Fixes

* **dispatch:** preserve gated tracker steps in a full graft ([#1551](https://github.com/shftwst/faff/issues/1551)) ([09998d8](https://github.com/shftwst/faff/commit/09998d85c018ae441c188854039d4aba17d59c55))
* **graft:** bind review and resume to one finalised diff ([#1599](https://github.com/shftwst/faff/issues/1599)) ([1962e5d](https://github.com/shftwst/faff/commit/1962e5dbd7902a75ee72984e64b28564b47fb746))
* **graft:** replay the exact write plan on confirmed tracker success ([#1553](https://github.com/shftwst/faff/issues/1553)) ([cda68c8](https://github.com/shftwst/faff/commit/cda68c800ed068449fe7d152397a90f0d71fc535))
* **prep:** preserve the approved digest when restaging tracker specs ([#1647](https://github.com/shftwst/faff/issues/1647)) ([28c67b1](https://github.com/shftwst/faff/commit/28c67b100f3e5c523f0fc32a25d8de1a3ec0417e))
* **prep:** recognise CRLF fences in readiness and approval checks ([#1644](https://github.com/shftwst/faff/issues/1644)) ([92dafb5](https://github.com/shftwst/faff/commit/92dafb5c87e2040613dea5f34ab3c2dadc09966c))
* **run:** account for verified discoveries in the wave ledger write ([#1615](https://github.com/shftwst/faff/issues/1615)) ([cba1963](https://github.com/shftwst/faff/commit/cba19630790efdc16a4a0aa77679bee837424e82))
* **run:** verify ledger and event history before granting same-run eligibility ([#1587](https://github.com/shftwst/faff/issues/1587)) ([933cfcb](https://github.com/shftwst/faff/commit/933cfcbbf787448a9d92f0763d18fc346479b269))
* **spec:** flag follow-up filing in completion criteria ([#1655](https://github.com/shftwst/faff/issues/1655)) ([535b882](https://github.com/shftwst/faff/commit/535b8820138b3b0fd49fd422a8d27c93722038ee))
* **spec:** keep open decisions and readiness fences parseable ([#1581](https://github.com/shftwst/faff/issues/1581)) ([bd99ee5](https://github.com/shftwst/faff/commit/bd99ee590bc0649aff48ac6d9057bc1d893cc7dd))
* **spec:** retain a verifiable outcome for small automated changes ([#1566](https://github.com/shftwst/faff/issues/1566)) ([841a773](https://github.com/shftwst/faff/commit/841a773230557262f298cce28c292ccfdeaab5a2))


### Performance Improvements

* **dispatch:** record sequential worker evidence during verification ([#1538](https://github.com/shftwst/faff/issues/1538)) ([42a1760](https://github.com/shftwst/faff/commit/42a1760736d25960c10256e9d8a08a238bd3df60))
* **graft:** return the verified post-open acknowledgement identity ([#1536](https://github.com/shftwst/faff/issues/1536)) ([09fc65c](https://github.com/shftwst/faff/commit/09fc65c9be6198384b94e08d6304d166bb3a8dec))
* **kernel:** let prep attach own spec provenance ([#1611](https://github.com/shftwst/faff/issues/1611)) ([0deb2c8](https://github.com/shftwst/faff/commit/0deb2c87bab06157134e3a9cd4d44cb2dd997a39))
* **methodology:** align compact diagnostics with the filing threshold ([#1619](https://github.com/shftwst/faff/issues/1619)) ([2214e16](https://github.com/shftwst/faff/commit/2214e16d94c020eef8995e6fb299709630ecced9))
* **review:** keep the iteration limit with graft and review one full diff ([#1651](https://github.com/shftwst/faff/issues/1651)) ([84a2adb](https://github.com/shftwst/faff/commit/84a2adbc29010a66894034da6803fdd001548d96))
* **review:** route adversarial review failures in the wrapper ([#1658](https://github.com/shftwst/faff/issues/1658)) ([81529f9](https://github.com/shftwst/faff/commit/81529f9d3f6fa0ea8a4bf171b6e6e4bcceb2acfc))
* **ship:** check push and squash access inside the landing command ([#1648](https://github.com/shftwst/faff/issues/1648)) ([07fadd2](https://github.com/shftwst/faff/commit/07fadd2b64a9f98f55954d199618a47ac51b481d))
* **tidy:** focus each diagnostic on its own criteria ([#1637](https://github.com/shftwst/faff/issues/1637)) ([16d9435](https://github.com/shftwst/faff/commit/16d9435496f739bab5d3db0f6da86e83fbc3e2f6))
* **tidy:** refer to the existing chain-gap criteria in place ([#1523](https://github.com/shftwst/faff/issues/1523)) ([ff54d10](https://github.com/shftwst/faff/commit/ff54d10d83a5512a028f730cec76e47cd89d0872))

## [0.48.0](https://github.com/shftwst/faff/compare/faff--v0.47.1...faff--v0.48.0) (2026-12-24)


### Features

* **delivery:** scope acceptance evidence to approved ticket deliveries ([#1479](https://github.com/shftwst/faff/issues/1479)) ([d96747b](https://github.com/shftwst/faff/commit/d96747b8178bcf9c0792385e4af6bf8ebd32dc68))
* **evidence:** define optional acceptance assessment facts ([#1474](https://github.com/shftwst/faff/issues/1474)) ([3399267](https://github.com/shftwst/faff/commit/3399267c906c7676b0e3d04365f615fdc3ab289b))
* **evidence:** define v0.4 tool verification schemas ([#1471](https://github.com/shftwst/faff/issues/1471)) ([94f49a8](https://github.com/shftwst/faff/commit/94f49a846efcea791f1b8ebf5e9a4434a5143e20))
* **evidence:** retain human admission beside spec review history ([#1469](https://github.com/shftwst/faff/issues/1469)) ([e349ad3](https://github.com/shftwst/faff/commit/e349ad3eb22efffcf61461c324b508a823eaff25))
* **evidence:** split machine and human AC verification rollups ([#1468](https://github.com/shftwst/faff/issues/1468)) ([035f298](https://github.com/shftwst/faff/commit/035f298fbe8bcc5e1459af657a9aa03505f2f792))
* **verification:** anchor AI tool checks for human-verifiable criteria ([#1472](https://github.com/shftwst/faff/issues/1472)) ([cf84d22](https://github.com/shftwst/faff/commit/cf84d229b1b14c9c4ef3c6141413e06805503d63))


### Bug Fixes

* **ac:** separate spec conflicts, evidence failures and pending QA ([#1475](https://github.com/shftwst/faff/issues/1475)) ([d8c90ae](https://github.com/shftwst/faff/commit/d8c90aefc7e1235b2d20b00d8ed0060f44a74e93))
* **adr:** finalise implementation decisions before review ([#1470](https://github.com/shftwst/faff/issues/1470)) ([8010a09](https://github.com/shftwst/faff/commit/8010a09e3a3fd789124dec8ea1d65b1070a3ebe5))
* **analysis:** find Claude transcripts in dotted worktree paths ([#1633](https://github.com/shftwst/faff/issues/1633)) ([3844983](https://github.com/shftwst/faff/commit/3844983227ccaf644a8c98652f28d125c9ee070d))
* **build:** align concise worktree guidance with setup behavior ([#1519](https://github.com/shftwst/faff/issues/1519)) ([fe4823b](https://github.com/shftwst/faff/commit/fe4823b4a425e84575afc39cb5b5c2deafe55db6))
* **cli:** refuse malformed and misnamed overlays at dispatch ([#1589](https://github.com/shftwst/faff/issues/1589)) ([bcb09f3](https://github.com/shftwst/faff/commit/bcb09f30047e616627b21a21c0dd7e44bd9c9ca4))
* **contract:** require explicit confirmation for shipped outcomes ([#1558](https://github.com/shftwst/faff/issues/1558)) ([0be0afd](https://github.com/shftwst/faff/commit/0be0afd92b54b6fd5aa34a71dcbac2e9456efa66))
* **e2e:** separate parent receipts from observed worker usage ([#1646](https://github.com/shftwst/faff/issues/1646)) ([9fa88ac](https://github.com/shftwst/faff/commit/9fa88ac9a69162a46ebef2b7fe3d9a0d44e1a7cd))
* **events:** reuse a verified receipt for a repeated contained filing ([#1635](https://github.com/shftwst/faff/issues/1635)) ([216a3df](https://github.com/shftwst/faff/commit/216a3df56b552fc127128841b4660e91d24c0718))
* **gates:** keep a failing test in clipped output ([#1592](https://github.com/shftwst/faff/issues/1592)) ([37512e0](https://github.com/shftwst/faff/commit/37512e0e25da2186b01b8c489dbc1d71dae4ee74))
* **graft:** validate ordinary review rounds before recording evidence ([#1660](https://github.com/shftwst/faff/issues/1660)) ([8bfda87](https://github.com/shftwst/faff/commit/8bfda8745d622202fb62d0a1ee112ede1eb356da))
* **graft:** verify declined holdouts as normal acceptance criteria ([#1467](https://github.com/shftwst/faff/issues/1467)) ([9dc8a11](https://github.com/shftwst/faff/commit/9dc8a11fc87075f4fd185c65fff6fa7a9e4cbbee))
* **integrity:** advance only from verified evidence bytes ([#1606](https://github.com/shftwst/faff/issues/1606)) ([d2a44b3](https://github.com/shftwst/faff/commit/d2a44b33e0d83530765166bbc1d13a8f54442bb0))
* **prep:** preserve explicit human acceptance criteria from source ([#1466](https://github.com/shftwst/faff/issues/1466)) ([b18c246](https://github.com/shftwst/faff/commit/b18c246ddcc4879406c9022d6dc20dde6df266cb))
* **prep:** preserve the parent run across attachment shells ([#1547](https://github.com/shftwst/faff/issues/1547)) ([6d13ba6](https://github.com/shftwst/faff/commit/6d13ba6975b347fdc2d614bd368cd0529d6b7921))
* **prose-size:** compare skill prose with the base branch in place of a committed baseline ([#1664](https://github.com/shftwst/faff/issues/1664)) ([3075a8f](https://github.com/shftwst/faff/commit/3075a8f11151c302d904112f779f889dbce48770))
* **run:** keep the parent prep marker across nested producers ([#1612](https://github.com/shftwst/faff/issues/1612)) ([c341cca](https://github.com/shftwst/faff/commit/c341cca50fb8f2f2e2c8b0e1b4a15ac726339284))
* **run:** preserve sibling evidence across interrupted waves ([#1600](https://github.com/shftwst/faff/issues/1600)) ([a3029da](https://github.com/shftwst/faff/commit/a3029da33c299ee27912466b08a302f3ff5551e9))
* **run:** record prep dispatch and the reconciled outcome at checkpoint ([#1602](https://github.com/shftwst/faff/issues/1602)) ([9f2eb1b](https://github.com/shftwst/faff/commit/9f2eb1b0e42bb6d6a58e35685d027c184ca82add))
* **run:** retain eligibility for acknowledged same-run tickets ([#1463](https://github.com/shftwst/faff/issues/1463)) ([9267d49](https://github.com/shftwst/faff/commit/9267d4909ff27d8a2a89d529a737de1bd592566d))
* **run:** separate scheduled reservations from inherited ledgers ([#1652](https://github.com/shftwst/faff/issues/1652)) ([77cd193](https://github.com/shftwst/faff/commit/77cd193db130f787b9f2ae4c1a26f6a2118cc386))
* **spec-review:** preserve and confirm every review receipt ([#1465](https://github.com/shftwst/faff/issues/1465)) ([747b84a](https://github.com/shftwst/faff/commit/747b84acf845e4fa8335ed9e4d8632f6599b868b))
* **spec:** explain why a deferred question still blocks a draft ([#1659](https://github.com/shftwst/faff/issues/1659)) ([0987e91](https://github.com/shftwst/faff/commit/0987e913cab19d7e86d19e7dcffb0a7f6ddfc0b8))
* **stack:** admit dependents of earlier-run open PRs safely ([#1464](https://github.com/shftwst/faff/issues/1464)) ([be5fad7](https://github.com/shftwst/faff/commit/be5fad77974d09c8d3e05f2b14b33461a4c7450e))
* **verification:** separate checks from deferred human QA ([#1473](https://github.com/shftwst/faff/issues/1473)) ([fc3a3ff](https://github.com/shftwst/faff/commit/fc3a3ff085f7da7c839220d57f3725c00a333088))
* **workflows:** use installed Node for JSON housekeeping ([#1487](https://github.com/shftwst/faff/issues/1487)) ([0277958](https://github.com/shftwst/faff/commit/02779586385553c15408b6bdadc85aaa36d63b84))


### Performance Improvements

* **beep-boop:** gate run opening in the preflight shell ([#1527](https://github.com/shftwst/faff/issues/1527)) ([09b4494](https://github.com/shftwst/faff/commit/09b4494257b8cc9df3056e2710d162afc6db88fd))
* **beep-boop:** shorten reporting and stop instructions ([#1486](https://github.com/shftwst/faff/issues/1486)) ([e7953bd](https://github.com/shftwst/faff/commit/e7953bd89e9df9b17dda952d8b17d671187ad08d))
* **concurrency:** remove contradictory sequential dependency recap ([#1537](https://github.com/shftwst/faff/issues/1537)) ([eba0bd7](https://github.com/shftwst/faff/commit/eba0bd7f4803c1bf3811b9621cea768655de7b25))
* **create:** shorten shared ticket template instructions ([#1509](https://github.com/shftwst/faff/issues/1509)) ([697165d](https://github.com/shftwst/faff/commit/697165d61e84f2c8a4e227efc17001cabbfa0bf5))
* **gates:** compact passing TAP receipts and keep an early diagnostic ([#1604](https://github.com/shftwst/faff/issues/1604)) ([777cc82](https://github.com/shftwst/faff/commit/777cc82754f3da30555e30f3b8b502c025aa2c76))
* **graft:** condense terminal returns and post-merge routing ([#1482](https://github.com/shftwst/faff/issues/1482)) ([581b2ce](https://github.com/shftwst/faff/commit/581b2ce2461d5d6bbb66758d0d19bd9f3ecc3950))
* **graft:** group final progress updates with evidence return ([#1561](https://github.com/shftwst/faff/issues/1561)) ([28ea516](https://github.com/shftwst/faff/commit/28ea51605e97f09e5cf0583477c0c122d2abcbfb))
* **graft:** load eligibility and calibration through the tracker guide ([#1550](https://github.com/shftwst/faff/issues/1550)) ([883ad9e](https://github.com/shftwst/faff/commit/883ad9eaf825c57a7e5f683873b52ca25ceb1b75))
* **graft:** pass the full capture path directly to holdout counts ([#1540](https://github.com/shftwst/faff/issues/1540)) ([6f59108](https://github.com/shftwst/faff/commit/6f5910855a950574cccb5e7837ad56e62d3388ee))
* **graft:** reuse terminal check rows after a foreground CI watch ([#1520](https://github.com/shftwst/faff/issues/1520)) ([658798b](https://github.com/shftwst/faff/commit/658798b3d15b54ef0be5494f182eab682fa9c8b6))
* **graft:** reuse the loaded autonomous decision contract ([#1526](https://github.com/shftwst/faff/issues/1526)) ([bcd26ed](https://github.com/shftwst/faff/commit/bcd26ed960ce80e3333a388a7911e6e6531553cb))
* **graft:** route a settled review once and report recorded rounds ([#1650](https://github.com/shftwst/faff/issues/1650)) ([116129f](https://github.com/shftwst/faff/commit/116129fbb9d1e5c1f433b314fcd1bbc2dad4b36b))
* **graft:** share the governed tracker write instructions ([#1480](https://github.com/shftwst/faff/issues/1480)) ([65ec5de](https://github.com/shftwst/faff/commit/65ec5de470f85992f45e541018121912dd05256f))
* **graft:** shorten landing and post-PR routing ([#1596](https://github.com/shftwst/faff/issues/1596)) ([a1bf42f](https://github.com/shftwst/faff/commit/a1bf42f912cb52ba885cfeeab925391e15a12959))
* **graft:** shorten the dispatch and landing outcome instructions ([#1481](https://github.com/shftwst/faff/issues/1481)) ([74decf5](https://github.com/shftwst/faff/commit/74decf558d96fe155b6a67b2d1105d70543c3382))
* **graft:** shorten the landing handoff and pin the custody pipeline ([#1563](https://github.com/shftwst/faff/issues/1563)) ([5604b2a](https://github.com/shftwst/faff/commit/5604b2aa889ce3158e3b20bd186c9d725734ffdf))
* **graft:** stop at a refused commit and chain bundled verification ([#1542](https://github.com/shftwst/faff/issues/1542)) ([3653d30](https://github.com/shftwst/faff/commit/3653d3009e69abc762c8c557541a09122b3a5d90))
* **jot:** consolidate intake and create recovery instructions ([#1508](https://github.com/shftwst/faff/issues/1508)) ([7244aff](https://github.com/shftwst/faff/commit/7244aff539a233784731a9ed38073c2c6aa168ee))
* **kernel:** condense shared appetite guidance ([#1496](https://github.com/shftwst/faff/issues/1496)) ([dcc752f](https://github.com/shftwst/faff/commit/dcc752f4f7bd26119c3fc7378098e2fe68aa3111))
* **kernel:** shorten contract and slot validation instructions ([#1489](https://github.com/shftwst/faff/issues/1489)) ([fe7e35e](https://github.com/shftwst/faff/commit/fe7e35e617cf334fa3e014f0e33527ce678e7a14))
* **kernel:** shorten shared config guidance ([#1514](https://github.com/shftwst/faff/issues/1514)) ([47e5c46](https://github.com/shftwst/faff/commit/47e5c46e19d347505a73760d7d753ebc0e75f05d))
* **map:** consolidate roadmap handoffs and tracker visibility rules ([#1512](https://github.com/shftwst/faff/issues/1512)) ([ffd7266](https://github.com/shftwst/faff/commit/ffd7266d6c5e860f5d96a9519ecfc16f9117ed6a))
* **methodology:** condense calibration evidence and thresholds ([#1494](https://github.com/shftwst/faff/issues/1494)) ([ebb16f9](https://github.com/shftwst/faff/commit/ebb16f971889bc63c63db271edd02dcccba5b62e))
* **methodology:** shorten agile output routing table ([#1488](https://github.com/shftwst/faff/issues/1488)) ([c4d0617](https://github.com/shftwst/faff/commit/c4d0617dc32204f2c057db88ed33ff019f5a9695))
* **methodology:** shorten the shared output contract ([#1483](https://github.com/shftwst/faff/issues/1483)) ([b8b878e](https://github.com/shftwst/faff/commit/b8b878e516d65e0294769be81a9e3292f1150a77))
* **park:** shorten shared recovery and re-entry instructions ([#1525](https://github.com/shftwst/faff/issues/1525)) ([fa5e335](https://github.com/shftwst/faff/commit/fa5e3353cb82a97cb568379219935f90b1d8bf46))
* **plot:** consolidate roadmap and appetite rules ([#1504](https://github.com/shftwst/faff/issues/1504)) ([a9339bc](https://github.com/shftwst/faff/commit/a9339bc92debc0177e431f907fdd27475bdbcfe5))
* **prep:** carry grounded exploration findings into the fresh spec ([#1518](https://github.com/shftwst/faff/issues/1518)) ([9230aba](https://github.com/shftwst/faff/commit/9230abaa1509193425c7e9debbac60247d524c89))
* **prep:** consolidate build consent and resume instructions ([#1544](https://github.com/shftwst/faff/issues/1544)) ([a0bbd51](https://github.com/shftwst/faff/commit/a0bbd513a1f0a603e5aa7c3f2d405391a6d48a00))
* **prep:** consolidate review hold and re-slice returns ([#1522](https://github.com/shftwst/faff/issues/1522)) ([413a88f](https://github.com/shftwst/faff/commit/413a88fca23f9b2ac14eb81066ec6517149b4cbd))
* **prep:** deliver conditional guidance with the review decision ([#1498](https://github.com/shftwst/faff/issues/1498)) ([23cde9f](https://github.com/shftwst/faff/commit/23cde9f43775b07814b94fd86b80ed3ba53487f2))
* **prep:** prepare the spec worker and its in-flight marker together ([#1545](https://github.com/shftwst/faff/issues/1545)) ([6e77091](https://github.com/shftwst/faff/commit/6e7709102c49e67fe3f2269a088fafd781b2c6f6))
* **prep:** resolve the reviewer with the lens selection ([#1510](https://github.com/shftwst/faff/issues/1510)) ([4ab1987](https://github.com/shftwst/faff/commit/4ab19871b1057c1dc79ef9c957fba2cd447846e6))
* **prep:** return ratification guidance with the interactive review ([#1609](https://github.com/shftwst/faff/issues/1609)) ([bf4cb6d](https://github.com/shftwst/faff/commit/bf4cb6da443074cda50f355f2228bc8114713966))
* **prep:** shorten repeated entry contracts ([#1485](https://github.com/shftwst/faff/issues/1485)) ([840717d](https://github.com/shftwst/faff/commit/840717d41e74c410a4c2d28afeddbbd52a03b4cb))
* **prep:** shorten round context and resolution rules ([#1516](https://github.com/shftwst/faff/issues/1516)) ([d3f89ef](https://github.com/shftwst/faff/commit/d3f89ef4581a5271ea765ef827168ea858c97326))
* **prep:** stage the shared spec handoff without echoing both files ([#1567](https://github.com/shftwst/faff/issues/1567)) ([e0d6152](https://github.com/shftwst/faff/commit/e0d61528b8af88f14bf2641ae276c924c4070d49))
* **review:** checkpoint a fresh pass and launch Phase 2 in one shell ([#1515](https://github.com/shftwst/faff/issues/1515)) ([c3e76c9](https://github.com/shftwst/faff/commit/c3e76c94f57d014ea9060ebbbf3b90db3b95f1c7))
* **review:** condense verdict and finding instructions ([#1503](https://github.com/shftwst/faff/issues/1503)) ([92105b9](https://github.com/shftwst/faff/commit/92105b91618205286bb68555d060e5b40bbae4be))
* **review:** shorten shared adversarial review instructions ([#1484](https://github.com/shftwst/faff/issues/1484)) ([7b44a07](https://github.com/shftwst/faff/commit/7b44a07c251fb43bc0859e92080573abe39f8eaf))
* **review:** use the supplied verdict rules before contract lookup ([#1614](https://github.com/shftwst/faff/issues/1614)) ([bbc6b20](https://github.com/shftwst/faff/commit/bbc6b209e2a0dee9847579dc65fbf9f68e45aa79))
* **run:** verify and advance held custody in one checkpoint ([#1608](https://github.com/shftwst/faff/issues/1608)) ([21a979b](https://github.com/shftwst/faff/commit/21a979b58d1bb0997e75a13e02ad9b6a34d49e54))
* **spec:** shorten formal spec authoring instructions ([#1493](https://github.com/shftwst/faff/issues/1493)) ([75f76f9](https://github.com/shftwst/faff/commit/75f76f9004dd3427a4707c1a7b40f6379356cf19))
* **spec:** trim repeated self-review instructions ([#1502](https://github.com/shftwst/faff/issues/1502)) ([cba7dc1](https://github.com/shftwst/faff/commit/cba7dc16842e33472bf7327834935d12660487a4))
* **tidy:** condense container rollup guidance ([#1499](https://github.com/shftwst/faff/issues/1499)) ([6e76726](https://github.com/shftwst/faff/commit/6e76726ab8c784ae34cf5cba6cd1cba2a37e4db2))
* **tracker:** elide confirmed spec copies in delegated correction scans ([#1495](https://github.com/shftwst/faff/issues/1495)) ([7fd527b](https://github.com/shftwst/faff/commit/7fd527b34362240d78436b6b2fd452a237793347))
* **wtf:** trim repeated automation preview examples ([#1513](https://github.com/shftwst/faff/issues/1513)) ([2b4e5ab](https://github.com/shftwst/faff/commit/2b4e5ab824f41479bc38bae9658b19b600fcb5bd))

## [0.47.1](https://github.com/shftwst/faff/compare/faff--v0.47.0...faff--v0.47.1) (2026-12-07)


### Bug Fixes

* **audit:** detect post-open gaps at every sentry check ([#1455](https://github.com/shftwst/faff/issues/1455)) ([b6c81d0](https://github.com/shftwst/faff/commit/b6c81d0839ae255cc527e44cd013a61441d4fc1d))
* **custody:** return checkpoint ledger write receipts ([#1456](https://github.com/shftwst/faff/issues/1456)) ([659c65b](https://github.com/shftwst/faff/commit/659c65ba9562c60c2b2913ad5ac734988769770b))
* **events:** preserve destination scope while staging anchors ([#1459](https://github.com/shftwst/faff/issues/1459)) ([387ebd0](https://github.com/shftwst/faff/commit/387ebd0db212c487cec3f96d62067f3c828afda4))
* **prep:** count unresolved self-review findings in the confidence cap ([#1460](https://github.com/shftwst/faff/issues/1460)) ([d580068](https://github.com/shftwst/faff/commit/d580068c79868f66dbb236b10129aa378f904a4c))
* **spec-review:** distinguish metadata revisions from unsound slices ([#1462](https://github.com/shftwst/faff/issues/1462)) ([a6f241f](https://github.com/shftwst/faff/commit/a6f241f056288679f840483fcba257081644395b))
* **spec-review:** distinguish transport failures and explain deadlines ([#1461](https://github.com/shftwst/faff/issues/1461)) ([c669962](https://github.com/shftwst/faff/commit/c66996265f79cb03c08eb99819c33db82a766db9))
* **summary:** show prep parks, holds and recorded PRs ([#1454](https://github.com/shftwst/faff/issues/1454)) ([8fe5c9b](https://github.com/shftwst/faff/commit/8fe5c9bcb4d00d3ff2d69c8b105fe0d7007453d2))
* **worktree:** preserve requested slash-separated branch names ([#1458](https://github.com/shftwst/faff/issues/1458)) ([3bafe3f](https://github.com/shftwst/faff/commit/3bafe3fcde68075f0805a60153994356c93d71a8))

## [0.47.0](https://github.com/shftwst/faff/compare/faff--v0.46.0...faff--v0.47.0) (2026-12-05)


### Features

* **admission:** record final wave admissions under the ledger lock ([#1421](https://github.com/shftwst/faff/issues/1421)) ([3d251e6](https://github.com/shftwst/faff/commit/3d251e61a5d6578911c9b187fe2721ea1548d8ff))
* **beep-boop:** collect post-merge annotations during run close ([#1368](https://github.com/shftwst/faff/issues/1368)) ([2b8b85b](https://github.com/shftwst/faff/commit/2b8b85b272aa03738e89b8e5ffa011c787987ba5))
* **beep-boop:** count stalled waves in the termination consult ([#1344](https://github.com/shftwst/faff/issues/1344)) ([3e0fc39](https://github.com/shftwst/faff/commit/3e0fc390d92dcc85d4ee7609ffbeda3fb305459a))
* **dispatch:** record verified member evidence on parallel returns ([#1338](https://github.com/shftwst/faff/issues/1338)) ([3117930](https://github.com/shftwst/faff/commit/31179302aa54d06e7787d82045b9877e5f1c9c78))
* **dispatch:** run the post-merge check and lease cleanup together ([#1429](https://github.com/shftwst/faff/issues/1429)) ([f4e000c](https://github.com/shftwst/faff/commit/f4e000c1c6c38543fa6b856ec487f45356d09c9d))
* **economics:** link worker requests to their build wave ([#1380](https://github.com/shftwst/faff/issues/1380)) ([7d5f349](https://github.com/shftwst/faff/commit/7d5f3491d7796d6057e1d5da21ce4085df327915))
* **economics:** measure CLI usage diagnostics in shell results ([#1406](https://github.com/shftwst/faff/issues/1406)) ([9b8c642](https://github.com/shftwst/faff/commit/9b8c642338e1eeea537e8fe6c5dfb6a9ce04c3bf))
* **economics:** measure tool failures and native request cache exposure ([#1397](https://github.com/shftwst/faff/issues/1397)) ([aad099e](https://github.com/shftwst/faff/commit/aad099eb4705f23f64012682cf4519e193a7a686))
* **economics:** retain bounded standalone prep request evidence ([#1377](https://github.com/shftwst/faff/issues/1377)) ([f6fed5c](https://github.com/shftwst/faff/commit/f6fed5cd98bd32b747693cfe04c61791b9d67141))
* **economics:** retain requested worker launch mode ([#1426](https://github.com/shftwst/faff/issues/1426)) ([cd794bb](https://github.com/shftwst/faff/commit/cd794bb1bdfc4c39025f8157772f5a0433016ee1))
* **economics:** retain worker handoff sizes and dispatch links ([#1378](https://github.com/shftwst/faff/issues/1378)) ([5c04d50](https://github.com/shftwst/faff/commit/5c04d5033ec29c53757986b0f58e3f8842f8352d))
* **graft:** record the declaration in the In Review plan call ([#1358](https://github.com/shftwst/faff/issues/1358)) ([b510127](https://github.com/shftwst/faff/commit/b510127e8b06d04d8db097dda1c56e9b8fdbda41))
* **graft:** recover the tracker handoff after PR open ([#1439](https://github.com/shftwst/faff/issues/1439)) ([0360ec0](https://github.com/shftwst/faff/commit/0360ec00c68e322188a9015810bc777050193425))
* **prep:** stage approved attachments during the review round ([#1419](https://github.com/shftwst/faff/issues/1419)) ([9476952](https://github.com/shftwst/faff/commit/94769527a4ddd2ac71ebd0509d47515cc595c2ea))
* retain request economics and SDK turns in normal runs ([#1376](https://github.com/shftwst/faff/issues/1376)) ([2622490](https://github.com/shftwst/faff/commit/2622490aa94983576ef32c020afc2f902f47a4d2))
* **review:** checkpoint Phase 2 within the bounded provider call ([#1392](https://github.com/shftwst/faff/issues/1392)) ([9e3a366](https://github.com/shftwst/faff/commit/9e3a3668e50f4783b5680a028c376c57cb892c36))
* **run:** report lifecycle timing and wake builds on evidence readiness ([#1409](https://github.com/shftwst/faff/issues/1409)) ([698b6ec](https://github.com/shftwst/faff/commit/698b6ecc570ce04e02448c5afeabb0791ebe210a))
* **ship:** sequence built-in landing through grant, merge and observation ([#1412](https://github.com/shftwst/faff/issues/1412)) ([56dc33d](https://github.com/shftwst/faff/commit/56dc33df9ab766645174d0f5bf25490ae92cd11e))
* **wtf:** distinguish immediate unlocks from downstream reach ([#1443](https://github.com/shftwst/faff/issues/1443)) ([9fbad7d](https://github.com/shftwst/faff/commit/9fbad7d5126c6554e5d435de3f0dbe452b47ce3c))


### Bug Fixes

* **beep-boop:** carry the wave stop reason through run close ([#1341](https://github.com/shftwst/faff/issues/1341)) ([1a2328f](https://github.com/shftwst/faff/commit/1a2328f31327fb081368f9430aca72aeb886eea4))
* **beep-boop:** keep the owner live between waves ([#1354](https://github.com/shftwst/faff/issues/1354)) ([32db032](https://github.com/shftwst/faff/commit/32db03267e4e47a1c7ba2687681ef67c31a6abee))
* **beep-boop:** use supported tracker filters for queue admission ([#1444](https://github.com/shftwst/faff/issues/1444)) ([f1d9bf2](https://github.com/shftwst/faff/commit/f1d9bf2243a7e51ef2e79242adddbe48d2ab8596))
* **budget:** include session-owned nested Claude worker transcripts ([#1374](https://github.com/shftwst/faff/issues/1374)) ([00f0ab6](https://github.com/shftwst/faff/commit/00f0ab6d4848e1999289ecc151c7485b0f089325))
* **budget:** meter split Claude responses once on newly minted runs ([#1373](https://github.com/shftwst/faff/issues/1373)) ([988fab6](https://github.com/shftwst/faff/commit/988fab63333b4aeef0cc1ea93ffbb3d7b29e9714))
* **checkpoint:** carry effects warning evidence through closeout ([#1414](https://github.com/shftwst/faff/issues/1414)) ([0483444](https://github.com/shftwst/faff/commit/04834441d270fe1055cabff42543fbc2c7b90645))
* **ci:** mark the watchdog timeout before killing node ([#1362](https://github.com/shftwst/faff/issues/1362)) ([b591542](https://github.com/shftwst/faff/commit/b591542ed8747a66f689f0269fc7fb2117d92779))
* **ci:** use pull_request for PR title validation ([#1452](https://github.com/shftwst/faff/issues/1452)) ([793a5c0](https://github.com/shftwst/faff/commit/793a5c0f6439c504dbdf3ddcf3c609c3f36da20b))
* **concurrency:** apply background mode on the worker launch itself ([#1428](https://github.com/shftwst/faff/issues/1428)) ([e6f2151](https://github.com/shftwst/faff/commit/e6f21512d160259537add0afeef55383cccdd675))
* **concurrency:** use the configured dependency policy default ([#1355](https://github.com/shftwst/faff/issues/1355)) ([0a03c79](https://github.com/shftwst/faff/commit/0a03c7956f32264c7cf8810770465203d0ee86c5))
* **dispatch:** authorize before shipment and observe the confirmed merge ([#1411](https://github.com/shftwst/faff/issues/1411)) ([ed54193](https://github.com/shftwst/faff/commit/ed54193e5d91d7831cde2ac03d2818815a4a2d8f))
* **dispatch:** include the acquired lease in the worker return contract ([#1424](https://github.com/shftwst/faff/issues/1424)) ([810c13c](https://github.com/shftwst/faff/commit/810c13c837b79ab61fad9eb76b3feee1771995f4))
* **dispatch:** release the build lease returned by its holder ([#1348](https://github.com/shftwst/faff/issues/1348)) ([4f13a05](https://github.com/shftwst/faff/commit/4f13a05340b28bff2c348dc344c8627b2e1c9f07))
* **economics:** isolate MCP cache attribution by worker ([#1384](https://github.com/shftwst/faff/issues/1384)) ([c5289db](https://github.com/shftwst/faff/commit/c5289db590db4947dbcf791ec9081bf7e65663cd))
* **effects:** reconcile confirmed squash commits without hiding unknown landings ([#1415](https://github.com/shftwst/faff/issues/1415)) ([77d2004](https://github.com/shftwst/faff/commit/77d20046137a5dffd43ce7194899159d930475c6))
* **graft:** accept resolved tracker state IDs from objects ([#1339](https://github.com/shftwst/faff/issues/1339)) ([cf46317](https://github.com/shftwst/faff/commit/cf463173fbda03bcdb6be7ed830de76d7ceb616a))
* **graft:** accept the live named tracker state in review planning ([#1417](https://github.com/shftwst/faff/issues/1417)) ([8dcabc3](https://github.com/shftwst/faff/commit/8dcabc3f3e4b445f8f7fcf95e2b12a92ea45e28c))
* **graft:** distinguish evidence text from the AC pass flag ([#1418](https://github.com/shftwst/faff/issues/1418)) ([80aecc7](https://github.com/shftwst/faff/commit/80aecc7f8e81a6df7ebfec2dd29aaea8103ae0ca))
* **graft:** honour live automation eligibility before claiming ([#1366](https://github.com/shftwst/faff/issues/1366)) ([eb56f2f](https://github.com/shftwst/faff/commit/eb56f2fe9126f44c4cdaa8eae3a093f10907706f))
* **graft:** pass the target branch to PR creation ([#1340](https://github.com/shftwst/faff/issues/1340)) ([03dcf86](https://github.com/shftwst/faff/commit/03dcf867f99fc1444eee770d4ef08e4125105333))
* **graft:** respect the bundled engineering gate action ([#1403](https://github.com/shftwst/faff/issues/1403)) ([f78d7a1](https://github.com/shftwst/faff/commit/f78d7a15a76f3aaae1712d5b17bac62810755ed5))
* **graft:** route review outcomes before opening the PR ([#1393](https://github.com/shftwst/faff/issues/1393)) ([615eca2](https://github.com/shftwst/faff/commit/615eca2236abae0befab94f8f3e79277a53ff541))
* **graft:** use embedded spec review evidence only when present ([#1363](https://github.com/shftwst/faff/issues/1363)) ([6873cb7](https://github.com/shftwst/faff/commit/6873cb75ab0ac2f7474193c40473083b9cb7934f))
* **labels:** skip transition adds for present labels ([#1359](https://github.com/shftwst/faff/issues/1359)) ([fbaaddb](https://github.com/shftwst/faff/commit/fbaaddba9af4e30ab7b3abc95403b648ee5164c5))
* **park:** make build recovery work before a PR exists ([#1399](https://github.com/shftwst/faff/issues/1399)) ([0c251ea](https://github.com/shftwst/faff/commit/0c251ea2e000a96892d55b1fa18cc5d5d7c76dd7))
* **planning:** show the graph edge direction at the ordering call ([#1342](https://github.com/shftwst/faff/issues/1342)) ([3958f40](https://github.com/shftwst/faff/commit/3958f402c44cdcab51a3c3d7d18817e103ee0996))
* **prep:** flag misplaced human-only markers during authoring ([#1437](https://github.com/shftwst/faff/issues/1437)) ([8caa575](https://github.com/shftwst/faff/commit/8caa575fb1fba3e4dd1f69f80330cb0e599843c6))
* **prep:** preserve the original before staging a refresh ([#1391](https://github.com/shftwst/faff/issues/1391)) ([634782e](https://github.com/shftwst/faff/commit/634782e6922ab6e81c0cf645b88759dfc88ed11b))
* **prep:** retain confirmed spec bytes through producer cleanup ([#1447](https://github.com/shftwst/faff/issues/1447)) ([ecc764d](https://github.com/shftwst/faff/commit/ecc764d2a1e0a7ec8dd6079312484e0e178802f1))
* **prep:** wait for attachment confirmation before starting review ([#1352](https://github.com/shftwst/faff/issues/1352)) ([a38a7e8](https://github.com/shftwst/faff/commit/a38a7e82c6867cff011e074ba624e22ebbe85a05))
* **review:** consume the diff captured by graft in both passes ([#1390](https://github.com/shftwst/faff/issues/1390)) ([0ebd79b](https://github.com/shftwst/faff/commit/0ebd79be2ff675aec48a5e1ee6669bc18f7ad943))
* **run:** accept explicit JSON on entry preflight ([#1423](https://github.com/shftwst/faff/issues/1423)) ([8c92e3b](https://github.com/shftwst/faff/commit/8c92e3b6c48e831f31c3cc684f1ea02fe61ad122))
* **run:** keep the convergence decision when closing a beep-boop run ([#1369](https://github.com/shftwst/faff/issues/1369)) ([66f85b6](https://github.com/shftwst/faff/commit/66f85b6d7671a2dadaf4599b37cbe4e152ae6092))
* **run:** respect the recorded wave consult decision at close ([#1413](https://github.com/shftwst/faff/issues/1413)) ([1d2bda5](https://github.com/shftwst/faff/commit/1d2bda570afddc593360078ebb6222e6f2fa8983))
* **scope:** give actionable filing facts at the containment check ([#1345](https://github.com/shftwst/faff/issues/1345)) ([83188a9](https://github.com/shftwst/faff/commit/83188a994368c692f85bd8848cef7b76dec9e82e))
* **skills:** pass the spec path to the Punt scanner ([#1407](https://github.com/shftwst/faff/issues/1407)) ([8564ae0](https://github.com/shftwst/faff/commit/8564ae0d35e3db3b7480bbdab9f6d3cdddd604eb))
* **spec-review:** allow the bounded foreground review to finish ([#1395](https://github.com/shftwst/faff/issues/1395)) ([5c83302](https://github.com/shftwst/faff/commit/5c833029ad5aae4ccb98334d6c2372430b07930d))
* **summary:** count reconciled prep attempts from run events ([#1416](https://github.com/shftwst/faff/issues/1416)) ([b5f27e5](https://github.com/shftwst/faff/commit/b5f27e5518e3047df67873166856794ed9258c68))
* **summary:** scope PR lookup to the recorded delivery ([#1425](https://github.com/shftwst/faff/issues/1425)) ([adce214](https://github.com/shftwst/faff/commit/adce2141efe5f0f4f7521621049e4c7b44ca5839))
* **tracker:** use the discovered lookup argument and field names ([#1394](https://github.com/shftwst/faff/issues/1394)) ([f545015](https://github.com/shftwst/faff/commit/f545015dce274831eae8d44eca7e3d6bfc312823))
* **wtf:** use merged tracker scope throughout the briefing ([#1357](https://github.com/shftwst/faff/issues/1357)) ([a5a99f0](https://github.com/shftwst/faff/commit/a5a99f0e7f22645dc19c4e57fcc1881f8c4da77f))


### Performance Improvements

* **beep-boop:** keep the run-event instructions focused on emission ([#1371](https://github.com/shftwst/faff/issues/1371)) ([77fd1a5](https://github.com/shftwst/faff/commit/77fd1a5528d3a036ab11ce43e3efef79e3e2b0c1))
* **beep-boop:** render the summary on successful close in one call ([#1349](https://github.com/shftwst/faff/issues/1349)) ([3461965](https://github.com/shftwst/faff/commit/346196529841f7b56593e3aaa6d49fbfc7e21e75))
* **beep-boop:** resolve wave mode in the run-open shell call ([#1433](https://github.com/shftwst/faff/issues/1433)) ([b64b303](https://github.com/shftwst/faff/commit/b64b303a8d5b3a5177cd2708c77c96d3e60f6436))
* **beep-boop:** supply the admission input at queue assembly ([#1343](https://github.com/shftwst/faff/issues/1343)) ([ca17cfe](https://github.com/shftwst/faff/commit/ca17cfef3ea59c48a0b2987456813883d4e919ab))
* **dispatch:** combine per-issue tracker reads with shipped closeout ([#1430](https://github.com/shftwst/faff/issues/1430)) ([f3b32c6](https://github.com/shftwst/faff/commit/f3b32c6f2409baa4761eb8fdac35c91676469820))
* **dispatch:** open the owned marker with a ready producer handoff ([#1436](https://github.com/shftwst/faff/issues/1436)) ([4dedb01](https://github.com/shftwst/faff/commit/4dedb01694a27274af48799901bc3728a13cf3f7))
* **dispatch:** return short producers on a fresh heartbeat ([#1360](https://github.com/shftwst/faff/issues/1360)) ([0f16c5d](https://github.com/shftwst/faff/commit/0f16c5dbee7e3b8084e4452117f02a194f80c220))
* **graft:** batch checklist setup with the independent issue read ([#1356](https://github.com/shftwst/faff/issues/1356)) ([4920761](https://github.com/shftwst/faff/commit/49207616fba3e84327800749eff554482c74bf91))
* **graft:** bind compact AC grades to the verified builder spec ([#1351](https://github.com/shftwst/faff/issues/1351)) ([086d166](https://github.com/shftwst/faff/commit/086d166370ae86366cb463ffa83b2866bcfce47e))
* **graft:** combine compatible claim breadcrumb writes ([#1361](https://github.com/shftwst/faff/issues/1361)) ([9c39cb5](https://github.com/shftwst/faff/commit/9c39cb5200b48b8cb7745243c616d40c29130d77))
* **graft:** grade the current spec without a temporary copy ([#1346](https://github.com/shftwst/faff/issues/1346)) ([8d80995](https://github.com/shftwst/faff/commit/8d809951b734d8376c478565cc3ef23798cf9af0))
* **graft:** read installed entry references directly in one batch ([#1370](https://github.com/shftwst/faff/issues/1370)) ([d45c89b](https://github.com/shftwst/faff/commit/d45c89b2e93581d4c53f47b0391786b9dcee1bb5))
* **graft:** record holdout offers from the full spec in one call ([#1422](https://github.com/shftwst/faff/issues/1422)) ([6e0fb36](https://github.com/shftwst/faff/commit/6e0fb3678e49e4efcbbb7ad901d446056daa5288))
* **graft:** reserve review-target lookups for ad-hoc forks ([#1365](https://github.com/shftwst/faff/issues/1365)) ([a1d5a82](https://github.com/shftwst/faff/commit/a1d5a8271d5dc4fa07df0b49c48a1731a3e57ba8))
* **graft:** resolve the title convention when opening the PR ([#1353](https://github.com/shftwst/faff/issues/1353)) ([bf6f258](https://github.com/shftwst/faff/commit/bf6f25828507396577f8afd94e40cd187a721230))
* **graft:** return evidence digests and scope counts together ([#1434](https://github.com/shftwst/faff/issues/1434)) ([de4beb1](https://github.com/shftwst/faff/commit/de4beb14dc6e791331aeed7ee31a2769b79f95bd))
* **intake:** mint git-only checklist keys in one batch ([#1432](https://github.com/shftwst/faff/issues/1432)) ([2041f08](https://github.com/shftwst/faff/commit/2041f0833ba35d876eb9a416da6e9d8b63dcf132))
* **kernel:** report gateway entry diagnostics in one call ([#1435](https://github.com/shftwst/faff/issues/1435)) ([8b5c28d](https://github.com/shftwst/faff/commit/8b5c28dd85ec5d60cf16d95351fe86c3a74d1c8f))
* **kernel:** shorten the shared methodology ordering rules ([#1404](https://github.com/shftwst/faff/issues/1404)) ([ba70038](https://github.com/shftwst/faff/commit/ba70038a33f66b0e7081657aa0a100be338c262c))
* **kernel:** shorten the shared unpark procedure ([#1381](https://github.com/shftwst/faff/issues/1381)) ([5a94180](https://github.com/shftwst/faff/commit/5a94180fba1b247dc2a86fe5ca9d089beaef238d))
* **methodology:** shorten the agile portfolio rules in place ([#1441](https://github.com/shftwst/faff/issues/1441)) ([bda3c4e](https://github.com/shftwst/faff/commit/bda3c4ebae9578e2b3b0a120058f4bca3f5f4cd7))
* **methodology:** shorten the shared human curation rules ([#1398](https://github.com/shftwst/faff/issues/1398)) ([05567aa](https://github.com/shftwst/faff/commit/05567aab0ca8147a114dbad119d2a33576d2326e))
* **plot:** load specialized mode instructions on use ([#1442](https://github.com/shftwst/faff/issues/1442)) ([aa0fcb5](https://github.com/shftwst/faff/commit/aa0fcb56f62303c67c382e39e1460a602103bd63))
* **prep:** batch independent operations in the parent wave ([#1410](https://github.com/shftwst/faff/issues/1410)) ([e71efb7](https://github.com/shftwst/faff/commit/e71efb75fa3079dfb774d6507d86747371e1f0ef))
* **prep:** hand shared drafts to spec self-review by path ([#1440](https://github.com/shftwst/faff/issues/1440)) ([4dcd23e](https://github.com/shftwst/faff/commit/4dcd23e4deecdd78980b927e036c12857aa7dd1a))
* **prep:** load installed entry references in one batch ([#1385](https://github.com/shftwst/faff/issues/1385)) ([8048056](https://github.com/shftwst/faff/commit/8048056a760253657cb334f384610d0eebfb8984))
* **prep:** overlap independent work within a wave ([#1408](https://github.com/shftwst/faff/issues/1408)) ([9619070](https://github.com/shftwst/faff/commit/9619070078e38e8e4a0fb277f7f58ca13c36579a))
* **prep:** shorten existing-spec and re-prep guidance ([#1388](https://github.com/shftwst/faff/issues/1388)) ([9261999](https://github.com/shftwst/faff/commit/926199942aa26bbd37893fbee215a9a59abcb8f8))
* **prep:** skip ADR mode lookup for an empty decision set ([#1401](https://github.com/shftwst/faff/issues/1401)) ([52bb228](https://github.com/shftwst/faff/commit/52bb228d943121fab4a1f7e688f326163c75a226))
* **rendering:** shorten policy while retaining context and visuals ([#1448](https://github.com/shftwst/faff/issues/1448)) ([a0ef508](https://github.com/shftwst/faff/commit/a0ef508206a3850715c0f7e7941a2c5d6aa466c2))
* **review:** shorten the appetite and escalation reminder ([#1405](https://github.com/shftwst/faff/issues/1405)) ([0eb0f31](https://github.com/shftwst/faff/commit/0eb0f311ef3eaf1e0a45970aef5c6a2218c1fb29))
* **review:** shorten the producer and adaptor contract summary ([#1400](https://github.com/shftwst/faff/issues/1400)) ([eb0659d](https://github.com/shftwst/faff/commit/eb0659d159125d8c08a9cedea874094217a67cdc))
* **routing:** shorten the shared resolve-before-park rules ([#1396](https://github.com/shftwst/faff/issues/1396)) ([ca56692](https://github.com/shftwst/faff/commit/ca566926a5eccbc8a54f60bcff81dfbd2dcabaa7))
* **scope:** return the priority comment with the filing plan ([#1350](https://github.com/shftwst/faff/issues/1350)) ([3d15682](https://github.com/shftwst/faff/commit/3d15682e737ea16e1c93096b7b56e46ff03946e4))
* **scope:** skip ancestry reads for direct placements and new roots ([#1347](https://github.com/shftwst/faff/issues/1347)) ([dee9439](https://github.com/shftwst/faff/commit/dee9439d097fd2c45bee52965085fcff48f99397))
* **skills:** batch installed plot and map references ([#1387](https://github.com/shftwst/faff/issues/1387)) ([45c9612](https://github.com/shftwst/faff/commit/45c961256f277d6af20bc7b4fefb370e0337e58f))
* **spec-review:** shorten the dispatcher's ratified scope reminder ([#1402](https://github.com/shftwst/faff/issues/1402)) ([ee42feb](https://github.com/shftwst/faff/commit/ee42feb4dbb250bdd9f1b10e6d631f1583855e28))
* **spec-review:** use the recorded contract decision at prep ([#1389](https://github.com/shftwst/faff/issues/1389)) ([41d6855](https://github.com/shftwst/faff/commit/41d68551bc3d16c82744466080ed917feae63fe4))
* **tidy:** batch live readiness routing with per-issue telemetry ([#1438](https://github.com/shftwst/faff/issues/1438)) ([e211110](https://github.com/shftwst/faff/commit/e211110c26b6a1ff16f74e742aeac8665890867b))
* **tidy:** batch the installed entry references ([#1386](https://github.com/shftwst/faff/issues/1386)) ([a7d0ee9](https://github.com/shftwst/faff/commit/a7d0ee97ff6466e7f04c85b9751bbebc9b36d3ef))
* **tidy:** shorten interactive report gates in place ([#1446](https://github.com/shftwst/faff/issues/1446)) ([c412578](https://github.com/shftwst/faff/commit/c412578e13ae00a49a8b6841e853af443cdf9a1f))
* **tidy:** skip fix corpus reads when no finding ticket exists ([#1431](https://github.com/shftwst/faff/issues/1431)) ([cc7ec10](https://github.com/shftwst/faff/commit/cc7ec10f987f0e76027626445ef38c57cd3be25c))
* **tracker:** reuse current discovery pages for post-spec scans ([#1367](https://github.com/shftwst/faff/issues/1367)) ([3fc2256](https://github.com/shftwst/faff/commit/3fc22565c5c77a40f78cb2d06764fc5f8fd71a37))
* **tracker:** shorten unattended marker and steering guidance ([#1383](https://github.com/shftwst/faff/issues/1383)) ([cd18ad1](https://github.com/shftwst/faff/commit/cd18ad14f7568c8ad312e7130cf26b9bc4c794c1))
* **wtf:** read the latest run summary in one bounded consult ([#1445](https://github.com/shftwst/faff/issues/1445)) ([2004e84](https://github.com/shftwst/faff/commit/2004e845b36786293607a5c481aed3aa89d5e2a1))

## [0.46.0](https://github.com/shftwst/faff/compare/faff--v0.45.0...faff--v0.46.0) (2026-11-27)


### Features

* **adr:** select the promotion input from the tracker or committed spec ([#1254](https://github.com/shftwst/faff/issues/1254)) ([9cd53ca](https://github.com/shftwst/faff/commit/9cd53cabffd694932ca0b89d77364c9b015889ff))
* **dispatch:** prepare an ordered build worker handoff ([#1232](https://github.com/shftwst/faff/issues/1232)) ([a3fa544](https://github.com/shftwst/faff/commit/a3fa544641fde6ec9be48fae2bba3e43bf4cd8ea))
* **dispatch:** prepare producer handoffs from slot and lane configuration ([#1264](https://github.com/shftwst/faff/issues/1264)) ([110ba5e](https://github.com/shftwst/faff/commit/110ba5ea53f587f09d6f2d715af3a05e2ca0fee8))
* **dispatch:** verify shared custody and member returns in one command ([#1258](https://github.com/shftwst/faff/issues/1258)) ([70d4b6b](https://github.com/shftwst/faff/commit/70d4b6bc356c8750910a45e801f87febdb4278a7))
* **eval:** a model-evaluation harness that scores a model, rolls it up by skill and stores the result (FAFF-1484) ([#1201](https://github.com/shftwst/faff/issues/1201)) ([831d5df](https://github.com/shftwst/faff/commit/831d5dff883595820fef57bb2446574a2d42a8aa))
* **gates:** return a validated engineering gate decision in one call ([#1289](https://github.com/shftwst/faff/issues/1289)) ([4fedabe](https://github.com/shftwst/faff/commit/4fedabe45e7244550b37253c2f3b3e14e5f403b4))
* **graft:** capture build checkpoints from the verified worktree head ([#1242](https://github.com/shftwst/faff/issues/1242)) ([b56f8f0](https://github.com/shftwst/faff/commit/b56f8f0b8bbf36760e8cc2f8e0b3053931b39c01))
* **graft:** record build review rounds once and route follow-up ([#1261](https://github.com/shftwst/faff/issues/1261)) ([8f11979](https://github.com/shftwst/faff/commit/8f119797f1a2a129cd6ac13c6d2ed16b0b09e155))
* **holdout:** project evaluator criteria and verify the stored receipt ([#1248](https://github.com/shftwst/faff/issues/1248)) ([b7d4f62](https://github.com/shftwst/faff/commit/b7d4f62ad6d0e95a06e53fd2602168083bfb6706))
* **land:** assess graft fixes from observed heads and check runs ([#1231](https://github.com/shftwst/faff/issues/1231)) ([513b6e7](https://github.com/shftwst/faff/commit/513b6e7f7c93d9356a2e62571ef0ad77be2f7a4f))
* **land:** bind failed fix accounting to a resumable attempt ([#1259](https://github.com/shftwst/faff/issues/1259)) ([1eca8f8](https://github.com/shftwst/faff/commit/1eca8f86e6f1dbc0a7a520570213affad9ba56c4))
* **next:** batch the prep queue transition from observed facts ([#1245](https://github.com/shftwst/faff/issues/1245)) ([9e1be48](https://github.com/shftwst/faff/commit/9e1be48e06a715e24afd9ae172066ceeb724b37f))
* **onboard:** preview the complete local overlay ([#1252](https://github.com/shftwst/faff/issues/1252)) ([b3917e1](https://github.com/shftwst/faff/commit/b3917e17fff2cd789903002a8d1a3e2739fde8ab))
* **park:** finalize records from confirmed effects ([#1243](https://github.com/shftwst/faff/issues/1243)) ([3388c2f](https://github.com/shftwst/faff/commit/3388c2ff61348fb5d0c0b8225ea794596c75656d))
* **planning:** share cycle membership and unlock counts across callers ([#1239](https://github.com/shftwst/faff/issues/1239)) ([74cb3f2](https://github.com/shftwst/faff/commit/74cb3f2817b9e98ad11250100101ac72722351ff))
* **prd:** share selection with standalone plot ([#1247](https://github.com/shftwst/faff/issues/1247)) ([abbe917](https://github.com/shftwst/faff/commit/abbe917f539fc25165250d9331f20696efc31ddf))
* **prep:** enforce the spec self-review confidence ceiling ([#1292](https://github.com/shftwst/faff/issues/1292)) ([df0cb70](https://github.com/shftwst/faff/commit/df0cb70e3bdae4e10bf8515cbb3269c81740aa73))
* **prep:** prepare local review context with one command ([#1219](https://github.com/shftwst/faff/issues/1219)) ([399084d](https://github.com/shftwst/faff/commit/399084de2fe335f63b8c252d6fbfb4071f71e691))
* **prep:** resume the spec judge one proposition at a time ([#1260](https://github.com/shftwst/faff/issues/1260)) ([b56d182](https://github.com/shftwst/faff/commit/b56d182445767c084b4817bd16453996ea2b6422))
* **pr:** plan the forward In Review transition ([#1250](https://github.com/shftwst/faff/issues/1250)) ([3184c70](https://github.com/shftwst/faff/commit/3184c70e7d9441e164cd59174cc1dfbb0bdd9920))
* **queue:** partition admitted builds from supplied scope facts ([#1234](https://github.com/shftwst/faff/issues/1234)) ([6716b92](https://github.com/shftwst/faff/commit/6716b920bb64cbe22f4dbf7f904e8c7fa7533cd0))
* **review:** publish build holds with retry-safe accounting ([#1263](https://github.com/shftwst/faff/issues/1263)) ([0a98ee1](https://github.com/shftwst/faff/commit/0a98ee10e3a910adfa8ce8b40207d939e4bc5f9a))
* **review:** resume the checkpoint bound to the captured diff ([#1240](https://github.com/shftwst/faff/issues/1240)) ([82a58cb](https://github.com/shftwst/faff/commit/82a58cbc39e879581626c360ab4e684e102d0a31))
* **run:** assemble the run-end reconciliation gate from observed facts ([#1237](https://github.com/shftwst/faff/issues/1237)) ([f3d6e13](https://github.com/shftwst/faff/commit/f3d6e137fc980e90b6d7efe7429f9b5055a9eec0))
* **run:** assemble the termination decision at each wave boundary ([#1262](https://github.com/shftwst/faff/issues/1262)) ([bd88fb8](https://github.com/shftwst/faff/commit/bd88fb88957f3cf4f23a9580a1f88ab5fed769c3))
* **run:** compose autonomous entry preflights ([#1246](https://github.com/shftwst/faff/issues/1246)) ([c67d7a0](https://github.com/shftwst/faff/commit/c67d7a0abdeefc0b03968ef2e52470a0f429fe12))
* **run:** keep discovered scope eligible during convergence ([#1335](https://github.com/shftwst/faff/issues/1335)) ([849b18d](https://github.com/shftwst/faff/commit/849b18dfd4998e15af259a867ea593902a551c08))
* **run:** map reconciled build returns to ledger outcomes ([#1236](https://github.com/shftwst/faff/issues/1236)) ([5bdae81](https://github.com/shftwst/faff/commit/5bdae815a49ce73e8b569b2528e157fbb4384d69))
* **run:** resolve convergence mode and the git-only termination consult ([#1253](https://github.com/shftwst/faff/issues/1253)) ([0d0907a](https://github.com/shftwst/faff/commit/0d0907adc14ed85e45238f8120ca75a3afe9e880))
* **scope:** plan autonomous filing from supplied facts ([#1249](https://github.com/shftwst/faff/issues/1249)) ([5fd5ed1](https://github.com/shftwst/faff/commit/5fd5ed18756df137ed2e595fc247c4e7560949da))
* **ship:** render delivery from the existing merge-gate receipt ([#1251](https://github.com/shftwst/faff/issues/1251)) ([78f103a](https://github.com/shftwst/faff/commit/78f103a1a12385b5ed2c0999fa59b6ca81321a65))
* **slots:** scaffold and check an explicit slot skill ([#1255](https://github.com/shftwst/faff/issues/1255)) ([bbbbca6](https://github.com/shftwst/faff/commit/bbbbca6c6c6177d0cc3f59399787a1644d331a29))
* **spec-review:** prepare lens requests for an L4 round ([#1235](https://github.com/shftwst/faff/issues/1235)) ([1960841](https://github.com/shftwst/faff/commit/1960841de3e46b3d5e9088a5a1c166e52a8dec7f))
* **spec-review:** record L4 lens receipts and preserve partial retry decisions ([#1238](https://github.com/shftwst/faff/issues/1238)) ([2f20b14](https://github.com/shftwst/faff/commit/2f20b14ab32418374e83c05497d0d374b468605a))
* **spec:** return compact author diagnostics ([#1241](https://github.com/shftwst/faff/issues/1241)) ([39c6cde](https://github.com/shftwst/faff/commit/39c6cde7ab61cbf653baaee2ab1b0fd19436c27a))
* **templates:** resolve ticket fields from supplied native and local templates ([#1244](https://github.com/shftwst/faff/issues/1244)) ([fad8a41](https://github.com/shftwst/faff/commit/fad8a41a36689cf7f5fa6b4cf4b4a180930d75b7))
* **tracker:** classify visibility and blockers from supplied facts ([#1233](https://github.com/shftwst/faff/issues/1233)) ([626f6a3](https://github.com/shftwst/faff/commit/626f6a3caf5f216975323cfdb9007e0b06a522a0))


### Bug Fixes

* **beep-boop:** admit in-wave dependencies and refill parallel builds ([#1336](https://github.com/shftwst/faff/issues/1336)) ([304c25e](https://github.com/shftwst/faff/commit/304c25e26136ef42dd460c3f8cf5445259061979))
* **cli:** answer the standard version probe ([#1319](https://github.com/shftwst/faff/issues/1319)) ([0435a20](https://github.com/shftwst/faff/commit/0435a20250d27bff47bc9a4d9b2126e4ffea5d9f))
* **dispatch:** accept an explicit JSON format for lane resolution ([#1320](https://github.com/shftwst/faff/issues/1320)) ([188b2b5](https://github.com/shftwst/faff/commit/188b2b5718e0b604d9ef5ba7a7a9596ab2bdad25))
* **graft:** open the reviewed PR from its feature worktree ([#1301](https://github.com/shftwst/faff/issues/1301)) ([64b4d6c](https://github.com/shftwst/faff/commit/64b4d6cf1bfb5ca3108509ea40e696cddae77df9))
* **graft:** return the foreground review verdict to its caller ([#1334](https://github.com/shftwst/faff/issues/1334)) ([05154a1](https://github.com/shftwst/faff/commit/05154a1775b5a569ccd5eea588810aeefe465661))
* **graft:** stop before review on a failed diff capture ([#1318](https://github.com/shftwst/faff/issues/1318)) ([0d1bf50](https://github.com/shftwst/faff/commit/0d1bf50345edc5618fe94f8a4caf9f88c478dca3))
* **graft:** use the same reviewer verdict for validation and evidence ([#1316](https://github.com/shftwst/faff/issues/1316)) ([0d82798](https://github.com/shftwst/faff/commit/0d82798a13eb430c96ab1a9f9fd61b7b424a3f03))
* **inflightcheck:** accept read-only marker list requests ([#1310](https://github.com/shftwst/faff/issues/1310)) ([33a273a](https://github.com/shftwst/faff/commit/33a273a4d3b6f75bf27f6d25a947003e92062761))
* **prdr:** preserve cited goals through planning arbitration ([#1282](https://github.com/shftwst/faff/issues/1282)) ([fad680f](https://github.com/shftwst/faff/commit/fad680fc79d63cc5fef4b89e390a91b3f5db783e))
* **prep:** check attachment ownership on the first return read ([#1307](https://github.com/shftwst/faff/issues/1307)) ([16065d7](https://github.com/shftwst/faff/commit/16065d72414ee68474216d997496157dadcec1b9))
* **review:** require one vote for each enabled lens ([#1287](https://github.com/shftwst/faff/issues/1287)) ([87e6621](https://github.com/shftwst/faff/commit/87e66219af3887a6f90bf910e53ba23d2f9469f0))
* **review:** select spec review lenses from project appetite ([#1285](https://github.com/shftwst/faff/issues/1285)) ([67c0674](https://github.com/shftwst/faff/commit/67c0674f98c9820212800a752206232e8421f341))
* **skills:** use the configured build claim store ([#1281](https://github.com/shftwst/faff/issues/1281)) ([985413d](https://github.com/shftwst/faff/commit/985413dbaf1caa51e451ae5fa3ad46377e2bf0d6))
* **spec-review:** finish a flushed batch with a lingering handle ([#1333](https://github.com/shftwst/faff/issues/1333)) ([8bae659](https://github.com/shftwst/faff/commit/8bae65985a1325228c22fcafcf408b47782dfd72))
* **spec-review:** heartbeat during bounded reviewer waits ([#1294](https://github.com/shftwst/faff/issues/1294)) ([2e2cd4b](https://github.com/shftwst/faff/commit/2e2cd4b1ff35f9cf92a6fdc73639dc9a4edcd40c))
* **spec:** report a missing DONE checklist during author review ([#1306](https://github.com/shftwst/faff/issues/1306)) ([a1e9a6a](https://github.com/shftwst/faff/commit/a1e9a6ab93aff9390513a7463a8c5227554006fc))
* **spec:** the confidence rubric rates any Punt the scanner does not mark eligible as medium (FAFF-1482) ([#1198](https://github.com/shftwst/faff/issues/1198)) ([31ca36e](https://github.com/shftwst/faff/commit/31ca36e7d3d55112edd7d8aab53c8e8864511fd6))
* **summary:** preserve unadmitted peer claims in the run report ([#1325](https://github.com/shftwst/faff/issues/1325)) ([1a33a46](https://github.com/shftwst/faff/commit/1a33a463c19c6b40c32b2be02383622c4c6e0f3c))
* **validation:** keep blocking diagnostics beside the final result ([#1322](https://github.com/shftwst/faff/issues/1322)) ([f8db21b](https://github.com/shftwst/faff/commit/f8db21b14c93a126b4789e7eb13a5c172545d891))


### Performance Improvements

* **beep-boop:** batch independent startup reference reads ([#1313](https://github.com/shftwst/faff/issues/1313)) ([e69b4ae](https://github.com/shftwst/faff/commit/e69b4ae2190509a6c4b3c5e5f2aa34963b832abd))
* **contributor:** trim 21 KB of inline adapter budget history ([#1324](https://github.com/shftwst/faff/issues/1324)) ([1ee9e98](https://github.com/shftwst/faff/commit/1ee9e98ee539f260ca615b576181d23a56a1fa6f))
* **gates:** heartbeat within bounded foreground runs ([#1293](https://github.com/shftwst/faff/issues/1293)) ([79026b3](https://github.com/shftwst/faff/commit/79026b3a0851976bc81d16c656a6569c745973db))
* **graft:** carry verified criteria through gate resumption ([#1326](https://github.com/shftwst/faff/issues/1326)) ([7964a88](https://github.com/shftwst/faff/commit/7964a88fdf0e2f92af0b2cf673b8755c3a54b06b))
* **graft:** load decision procedures only for live intents ([#1302](https://github.com/shftwst/faff/issues/1302)) ([5515534](https://github.com/shftwst/faff/commit/55155348a5f99bbf4eeb1d178b2455084e9b845f))
* **graft:** load landing instructions at the merge handoff ([#1300](https://github.com/shftwst/faff/issues/1300)) ([9a0ec4a](https://github.com/shftwst/faff/commit/9a0ec4af0c2bc5466b677e9fb333d7891098356b))
* **graft:** load review escalation procedures on demand ([#1304](https://github.com/shftwst/faff/issues/1304)) ([aaece2b](https://github.com/shftwst/faff/commit/aaece2b8344ea6df9eb5706c381a62e503c278c2))
* **graft:** project the live tracker fields needed to claim work ([#1327](https://github.com/shftwst/faff/issues/1327)) ([f60e65e](https://github.com/shftwst/faff/commit/f60e65e068ae91913dac2e2b2ac98c1f403fb51c))
* **graft:** publish and verify the build checkpoint in one call ([#1308](https://github.com/shftwst/faff/issues/1308)) ([92a23d6](https://github.com/shftwst/faff/commit/92a23d633d7a792930013b75eb5e50ee13500ea6))
* **graft:** render PR acceptance criteria from committed evidence ([#1329](https://github.com/shftwst/faff/issues/1329)) ([816e721](https://github.com/shftwst/faff/commit/816e72134d69cc66d930a015a57af537496046b5))
* **graft:** return verified acceptance criteria with the gate result ([#1296](https://github.com/shftwst/faff/issues/1296)) ([b026582](https://github.com/shftwst/faff/commit/b026582013c7e1224b269d0c739901722f6659c7))
* **graft:** share delivery preflight with the default ship producer ([#1331](https://github.com/shftwst/faff/issues/1331)) ([7ac8440](https://github.com/shftwst/faff/commit/7ac844055ace2a9285e829d1022f79fe30a6b4b0))
* **land:** compact identical foreground CI polls ([#1291](https://github.com/shftwst/faff/issues/1291)) ([dd50a0b](https://github.com/shftwst/faff/commit/dd50a0bdfdc84124c0ecd12cceac3239a3e23c47))
* **methodology:** condense the seven agile delivery principles ([#1311](https://github.com/shftwst/faff/issues/1311)) ([9061c5b](https://github.com/shftwst/faff/commit/9061c5bdde8db13e2dd3a244ed780e1bc94ed20d))
* **onboard:** load tracker guidance when discovery starts ([#1220](https://github.com/shftwst/faff/issues/1220)) ([3fbb7c0](https://github.com/shftwst/faff/commit/3fbb7c0e2233e7c84457676ece57ff05bd9e5540))
* **prep:** advance spec adjudication to the next caller decision ([#1314](https://github.com/shftwst/faff/issues/1314)) ([e1c2fca](https://github.com/shftwst/faff/commit/e1c2fca5eea19a2c10223e66515c465d4796f82a))
* **prep:** call prepared adversarial reviewers directly ([#1295](https://github.com/shftwst/faff/issues/1295)) ([a922ae6](https://github.com/shftwst/faff/commit/a922ae600c6be32dc04d577f3cd8b17e661d39be))
* **prep:** condense the human ratification procedure ([#1312](https://github.com/shftwst/faff/issues/1312)) ([6abe2a9](https://github.com/shftwst/faff/commit/6abe2a9a8908a5bed0af34155821675b4aba4095))
* **prep:** give the eligibility argument at its call site ([#1309](https://github.com/shftwst/faff/issues/1309)) ([640d50f](https://github.com/shftwst/faff/commit/640d50fafbc759e0d659c4628d5768a31e995abd))
* **prep:** prepare and verify the approved spec attachment ([#1317](https://github.com/shftwst/faff/issues/1317)) ([cf87daf](https://github.com/shftwst/faff/commit/cf87dafeb27ba215d35b938f9d543c61ecdd860d))
* **prep:** record the fresh review and prepare its verified attachment ([#1332](https://github.com/shftwst/faff/issues/1332)) ([1f81ba0](https://github.com/shftwst/faff/commit/1f81ba0c0671d7d936a3d67088f764f4244585bd))
* **prep:** state the spec artifact lifecycle once ([#1315](https://github.com/shftwst/faff/issues/1315)) ([b3d9e02](https://github.com/shftwst/faff/commit/b3d9e02a3de371dc0053fae1ca63c186c3c96336))
* **recovery:** check the shared store before restoring a landing ([#1290](https://github.com/shftwst/faff/issues/1290)) ([e29d971](https://github.com/shftwst/faff/commit/e29d971208be47fd620de09a64b9c8fb6e4c0002))
* **review:** prepare and launch code review in one foreground call ([#1328](https://github.com/shftwst/faff/issues/1328)) ([b8a1d98](https://github.com/shftwst/faff/commit/b8a1d98bbf9e4dee752bc0d623937f8dbb060348))
* **skills:** condense autonomous queue and park rules ([#1284](https://github.com/shftwst/faff/issues/1284)) ([812b6de](https://github.com/shftwst/faff/commit/812b6de238c5124f953bed156f538bd9d2813d68))
* **skills:** condense beep-boop run ledger instructions ([#1275](https://github.com/shftwst/faff/issues/1275)) ([7fe672c](https://github.com/shftwst/faff/commit/7fe672c15011e7070cc3edd639f6a16c14bbca91))
* **skills:** consume existing CLI outcomes in autonomous workflows ([#1323](https://github.com/shftwst/faff/issues/1323)) ([bd3eed9](https://github.com/shftwst/faff/commit/bd3eed9c0a927f6cccaa311dc92c875453845c4e))
* **skills:** delegate automation eligibility to its existing verdict ([#1277](https://github.com/shftwst/faff/issues/1277)) ([2416bc6](https://github.com/shftwst/faff/commit/2416bc62bdb4caa2d496bf7fb7361f0cf4d3e032))
* **skills:** fit the full kernel within its former first page ([#1273](https://github.com/shftwst/faff/issues/1273)) ([3b33de2](https://github.com/shftwst/faff/commit/3b33de280df4e98c1801ababd4229f8e58f849dd))
* **skills:** shorten interactive chaining and recovery instructions ([#1286](https://github.com/shftwst/faff/issues/1286)) ([8e881b4](https://github.com/shftwst/faff/commit/8e881b4c216e0f952f3b16490cc0e85336fab9c4))
* **skills:** shorten live tracker reads at eligibility gates ([#1280](https://github.com/shftwst/faff/issues/1280)) ([3cf0e16](https://github.com/shftwst/faff/commit/3cf0e16588cec15f1688cbdbce47569194004003))
* **skills:** shorten park classification and re-entry instructions ([#1278](https://github.com/shftwst/faff/issues/1278)) ([94528af](https://github.com/shftwst/faff/commit/94528af5f4113c587b68b5fbc0bd2c7bf0768612))
* **skills:** shorten the shared producer dispatch instructions ([#1272](https://github.com/shftwst/faff/issues/1272)) ([2197f3e](https://github.com/shftwst/faff/commit/2197f3e3c35eb73e0e7d2bbd72c330d2cf2b89d9))
* **skills:** shorten tracker discovery and spec lookup ([#1276](https://github.com/shftwst/faff/issues/1276)) ([1db49cc](https://github.com/shftwst/faff/commit/1db49ccb036ab7dc7cf969a8adb7b13128266861))
* **skills:** shorten tracker topology and containment rules ([#1279](https://github.com/shftwst/faff/issues/1279)) ([07fbce5](https://github.com/shftwst/faff/commit/07fbce5897da32bf457ae019a9781257e458cd74))
* **skills:** use resolved control labels in autonomous workflows ([#1274](https://github.com/shftwst/faff/issues/1274)) ([5d53e4c](https://github.com/shftwst/faff/commit/5d53e4cc935fcc34486283dec5871858da70e212))
* **skills:** use the CLI result for model and effort selection ([#1321](https://github.com/shftwst/faff/issues/1321)) ([2537137](https://github.com/shftwst/faff/commit/25371371a16530a0a4f9f7632dec322ec5b6105c))
* **skills:** use the prepared handoff for producer calls ([#1283](https://github.com/shftwst/faff/issues/1283)) ([a1061fa](https://github.com/shftwst/faff/commit/a1061fa1488940e5bd13452ab6197404ab96996e))
* **spec-review:** run the full lens pass in one caller action ([#1271](https://github.com/shftwst/faff/issues/1271)) ([caf259d](https://github.com/shftwst/faff/commit/caf259d83517ceebf91402233340be50a45e292d))

## [0.45.0](https://github.com/shftwst/faff/compare/faff--v0.44.0...faff--v0.45.0) (2026-11-16)


### Features

* **admissibility:** refuse untagged human-judgement DONE items at lights-out admission ([#1196](https://github.com/shftwst/faff/issues/1196)) ([ea6c2b8](https://github.com/shftwst/faff/commit/ea6c2b82ad7ee574992dce059a18182b25ad9e14))
* **beep-boop:** build-queue admission calls faff graft admit (FAFF-1434) ([#1175](https://github.com/shftwst/faff/issues/1175)) ([ef0aec5](https://github.com/shftwst/faff/commit/ef0aec5196c0e1bc6c1c19c7cfcbeccc37ae0b70))
* **cost-tables:** price claude-opus-5-5, claude-sonnet-5-5, claude-fable-5-1 (FAFF-1199) ([#1142](https://github.com/shftwst/faff/issues/1142)) ([3bef562](https://github.com/shftwst/faff/commit/3bef562a200798b38bdf26fbba8de1ccdfdb5824))
* **decision-capture:** a suppressed capture's reason keeps its violations when the kernel name is long (FAFF-1421) ([#1161](https://github.com/shftwst/faff/issues/1161)) ([bfe1cbd](https://github.com/shftwst/faff/commit/bfe1cbd6843be2374e93a6142e700c0812a84f4c))
* **eval:** controlled-run harness for the review-findings comment operation ([#1186](https://github.com/shftwst/faff/issues/1186)) ([606c531](https://github.com/shftwst/faff/commit/606c531ef3415da5ab22b6cbbee18df8b9f92e6d))
* **evidence:** human-only-acs.json contract, writer and reader, and dod classify marks needs-human items (FAFF-1476 part 1) ([#1190](https://github.com/shftwst/faff/issues/1190)) ([034c2bd](https://github.com/shftwst/faff/commit/034c2bd2129774cd5ac15e262fea77b4a34bbc5a))
* **evidence:** human-only-acs.json joins the return-by-digest and custody rosters (FAFF-1478) ([#1195](https://github.com/shftwst/faff/issues/1195)) ([89387a0](https://github.com/shftwst/faff/commit/89387a004e5e5d274e301c293626fa03084277f5))
* **evidence:** refuse to mint anchors that fail their schema (FAFF-1261) ([#1086](https://github.com/shftwst/faff/issues/1086)) ([9e304ed](https://github.com/shftwst/faff/commit/9e304ed5d92342951c93c7b7cd852af63df863db))
* **gates:** faff gates run --budget-secs N --resume, so a lane can finish a long gate run across foreground calls (FAFF-1405) ([#1158](https://github.com/shftwst/faff/issues/1158)) ([d0414ee](https://github.com/shftwst/faff/commit/d0414ee49fcc5cd9499d26632f3dfa12ea5470fd))
* **graft:** faff graft admit runs graft's Step 2 gate chain as one read-only command (FAFF-1414) ([#1166](https://github.com/shftwst/faff/issues/1166)) ([8e8765d](https://github.com/shftwst/faff/commit/8e8765d48b3a88df2bf5ebe023d0f1b2d57ece69))
* **merge-floor:** an unattended merge skips a pending human-only AC and lists it (FAFF-1475) ([#1193](https://github.com/shftwst/faff/issues/1193)) ([06c6b17](https://github.com/shftwst/faff/commit/06c6b17db7e3c38970f3547096d2bc64cef856fa))
* **merge:** faff merge authorize and observe write a stopped governed graft's merge grants from the run's own facts (FAFF-1426) ([#1165](https://github.com/shftwst/faff/issues/1165)) ([5af26c8](https://github.com/shftwst/faff/commit/5af26c8af6241d292f61575592b15cec454fbbaa))
* **pr-open:** faff pr open mints human-only-acs.json from the captured spec (FAFF-1476 part 2) ([#1192](https://github.com/shftwst/faff/issues/1192)) ([a039f9d](https://github.com/shftwst/faff/commit/a039f9d1e0b3924d36b821beeab5d4fa098c3682))
* **prep:** faff prep attach and collate-evidence --from-judge (FAFF-1406) ([#1156](https://github.com/shftwst/faff/issues/1156)) ([55c0f79](https://github.com/shftwst/faff/commit/55c0f79507a1eb5f7a219d8362a5dc661d6b9e77))
* **prep:** faff prep attach records the lights-out admissibility result on every staged spec (FAFF-1443) ([#1171](https://github.com/shftwst/faff/issues/1171)) ([8d111cb](https://github.com/shftwst/faff/commit/8d111cb9b501f0a611fdbf8e2b9a5bc90404a174))
* **pr:** faff pr open runs graft's Step 9b PR opening as one command (FAFF-1416) ([#1174](https://github.com/shftwst/faff/issues/1174)) ([00e1e54](https://github.com/shftwst/faff/commit/00e1e54dafa15980728f1185766f797a7eb1d957))
* **prose-size:** ratchet skill prose in bytes and tally its history from git (FAFF-1442) ([#1172](https://github.com/shftwst/faff/issues/1172)) ([0075311](https://github.com/shftwst/faff/commit/007531198578257c07f917b1db6ef21714a4cff5))
* **regions:** fail regions check on a new bin/lib JavaScript module with no TypeScript source (FAFF-1431) ([#1164](https://github.com/shftwst/faff/issues/1164)) ([608181a](https://github.com/shftwst/faff/commit/608181ac404564d61814b65c6ea5b241aef1e572))
* **rule-inventory:** fail a PR whose deleted skill prose maps to no rule-inventory row (FAFF-1428) ([#1182](https://github.com/shftwst/faff/issues/1182)) ([3eb1f6d](https://github.com/shftwst/faff/commit/3eb1f6d3c35e7f371bb544ebfe30d220be6c7803))
* **run:** faff run checkpoint runs beep-boop's between-units checkpoint as one verb (FAFF-1436) ([#1169](https://github.com/shftwst/faff/issues/1169)) ([948a8f1](https://github.com/shftwst/faff/commit/948a8f1d2f5950cc6c160639a0d9a76edc9c7f0d))
* **run:** faff run open and run close run beep-boop's run-start and run-end bracket as two verbs (FAFF-1437) ([#1173](https://github.com/shftwst/faff/issues/1173)) ([f6297f8](https://github.com/shftwst/faff/commit/f6297f83536aa95d901a6d8d1700b83c58ed7fc5))
* **run:** faff run summary renders beep-boop's run summary from the run directory (FAFF-1435) ([#1168](https://github.com/shftwst/faff/issues/1168)) ([56eb34c](https://github.com/shftwst/faff/commit/56eb34c384607131dcc6931af06f3726ffbb9c01))
* **run:** faff run trigger runs beep-boop's L4 run-start trigger as one verb (FAFF-1418) ([#1177](https://github.com/shftwst/faff/issues/1177)) ([64ae7d9](https://github.com/shftwst/faff/commit/64ae7d99d5524b94a3a58d592bdb2354cca82c54))
* **runner:** skip pre-check hits a drain declined and nobody changed since (FAFF-1412) ([#1157](https://github.com/shftwst/faff/issues/1157)) ([09074e2](https://github.com/shftwst/faff/commit/09074e278543a2bf6d404fba87def5da718c95a7))
* **spec-review:** collate-evidence --comment writes spec-review-verdict.json itself (FAFF-1467) ([#1183](https://github.com/shftwst/faff/issues/1183)) ([1a918e4](https://github.com/shftwst/faff/commit/1a918e444917cced487c73f24149f4d797ea3a73))
* **spec-review:** faff spec-review round and hold run prep's post-dispatch gate and holds as two verbs (FAFF-1417) ([#1178](https://github.com/shftwst/faff/issues/1178)) ([dc23bdf](https://github.com/shftwst/faff/commit/dc23bdf283b1d8d0db983d22791a151bd6753a2c))
* **worktree:** faff worktree ensure runs graft's Step 3 worktree provisioning as one command (FAFF-1415) ([#1176](https://github.com/shftwst/faff/issues/1176)) ([89a00f6](https://github.com/shftwst/faff/commit/89a00f665340d7890a5236c2aa2fd5f950e3c177))


### Bug Fixes

* **budget:** anchor the until deadline at the run's start so it can breach (FAFF-1444) ([#1170](https://github.com/shftwst/faff/issues/1170)) ([d6d845d](https://github.com/shftwst/faff/commit/d6d845d4f068d2b480c6d3a4c9cf66595bdc8f20))
* **custody:** admit the faff_version stamp in a custody verdict (FAFF-1424) ([#1160](https://github.com/shftwst/faff/issues/1160)) ([d95b158](https://github.com/shftwst/faff/commit/d95b1582584421ae6fe7db22c1f016a3b9c263cf))
* **eval:** the local driver sends LOCAL_API_KEY as its auth token ([#1188](https://github.com/shftwst/faff/issues/1188)) ([3cc14f6](https://github.com/shftwst/faff/commit/3cc14f6ee0790e2ad2e3a02217aae92b36c91b6b))
* **shared-infra:** a failed main-checkout git probe inside a repo exits 2 instead of skipping the config fallback (FAFF-1463) ([#1181](https://github.com/shftwst/faff/issues/1181)) ([2a6062a](https://github.com/shftwst/faff/commit/2a6062a2563e937158668d61d32683203fa1fd72))
* **spec-commit:** surface the over-withholding advisory and return the commit-subject scheme (FAFF-1429) ([#1184](https://github.com/shftwst/faff/issues/1184)) ([f767bdd](https://github.com/shftwst/faff/commit/f767bdd1c0a78f6259c335742c1567a074f512a0))
* **worktree:** refuse unsafe fresh creates and report the base a fresh worktree used (FAFF-1454) ([#1185](https://github.com/shftwst/faff/issues/1185)) ([3633d8a](https://github.com/shftwst/faff/commit/3633d8a4cfb3ba85c4b104f61d708328c7cd39e2))

## [0.44.0](https://github.com/shftwst/faff/compare/faff--v0.43.0...faff--v0.44.0) (2026-10-28)


### Features

* **commissaire:** audit anchor validates per-unit anchors before it mints them (FAFF-1333) ([#1145](https://github.com/shftwst/faff/issues/1145)) ([7c2961c](https://github.com/shftwst/faff/commit/7c2961c4b8de8d28f08fa6863e3fefa1cb3a14aa))
* **decision-capture:** a suppressed capture names the event type, kernel and rule that refused it (FAFF-1354) ([#1097](https://github.com/shftwst/faff/issues/1097)) ([484a362](https://github.com/shftwst/faff/commit/484a362ffe2f69330fcd8c1f6c0f2ce670fd052a))
* **discovered-scope:** discovered scope carries a priority, and each filed ticket explains its priority in a comment (FAFF-1399) ([#1134](https://github.com/shftwst/faff/issues/1134)) ([e373de2](https://github.com/shftwst/faff/commit/e373de2ecd3ab2047e6fc5b624b9cdb25b21af01))
* **evidence-scope:** scope a per-issue anchor's event-chain judgement to the anchored issue (FAFF-1347) ([#1139](https://github.com/shftwst/faff/issues/1139)) ([3f7e2d4](https://github.com/shftwst/faff/commit/3f7e2d474a1a34d06ee97d0cd5a5b574fb85d787))
* **FAFF-1016:** bundle verify --bundle-store override, git-remote trust gate, publish rejection ([#1127](https://github.com/shftwst/faff/issues/1127)) ([8a987b7](https://github.com/shftwst/faff/commit/8a987b7861aff73b2c5b00e3a303b27a1879641b))
* **graft:** resume a judge-stage build hold into the build judge (FAFF-1249) ([#1153](https://github.com/shftwst/faff/issues/1153)) ([0e39141](https://github.com/shftwst/faff/commit/0e391419ff24db591875836aeb6d8328dd25fbca))
* **holdout:** report env-unreachable criteria distinct from human-only checks (FAFF-1292) ([#1149](https://github.com/shftwst/faff/issues/1149)) ([ebefd64](https://github.com/shftwst/faff/commit/ebefd640d99c84dc98cd29a4413aa4d08aedc8f6))
* **schema:** the subset validator supports maxItems and the conclusion range is bounded in the schema (FAFF-1283) ([#1140](https://github.com/shftwst/faff/issues/1140)) ([a366248](https://github.com/shftwst/faff/commit/a366248ac2dca16759b90263e1e9bde20f1716c7))
* **spec-review:** carry approval forward on a paths-only refresh (FAFF-1271) ([#1129](https://github.com/shftwst/faff/issues/1129)) ([4ed2790](https://github.com/shftwst/faff/commit/4ed27904796dc9740d1cedf60109c6ce4f45567a))
* **spec-review:** flag a Scenarios unit that names a test file (FAFF-1364) ([#1132](https://github.com/shftwst/faff/issues/1132)) ([d20ca68](https://github.com/shftwst/faff/commit/d20ca68edfb2b1a4adf4ac8e17c66198f1a2bd70))
* **spec-review:** flag prose Scenarios units before spec rating and at build admission (FAFF-1293) ([#1151](https://github.com/shftwst/faff/issues/1151)) ([5f0263e](https://github.com/shftwst/faff/commit/5f0263e7a5260c08ef30bdd9b0c9cda0712a90ae))
* **spec-review:** record the ratifier on decisions — agent-chosen vs human-ratified (FAFF-1079) ([#1121](https://github.com/shftwst/faff/issues/1121)) ([e895df5](https://github.com/shftwst/faff/commit/e895df51a2d19cdfff2d6843363915c448431169))
* **spec:** faff spec commit and faff spec verify for graft (FAFF-1404) ([#1152](https://github.com/shftwst/faff/issues/1152)) ([b788369](https://github.com/shftwst/faff/commit/b7883697d81dc5fe6ca66cd35e32db02780fdc46))
* **validate-adapters:** FAIL skill prose passing the deprecated --issue to the faff commissaire facade (FAFF-1207) ([#1147](https://github.com/shftwst/faff/issues/1147)) ([9d4112c](https://github.com/shftwst/faff/commit/9d4112cfaf8302b5ba771d8d1b38e254e0ee1192))
* **version:** runs, preps and grafts record which faff version wrote them (FAFF-1395) ([#1138](https://github.com/shftwst/faff/issues/1138)) ([3f496e0](https://github.com/shftwst/faff/commit/3f496e05d1b7905bc8d921d2d037f055f29a5206))


### Bug Fixes

* **config:** adversarial.spec_judge/build_judge max-tokens -&gt; max_tokens (FAFF-1403) ([#1135](https://github.com/shftwst/faff/issues/1135)) ([0e9a6cc](https://github.com/shftwst/faff/commit/0e9a6ccccf33af4476b8f8dad4391e1380d1ef9e))
* **config:** narrow the EEXIST/ENOTDIR catch in cmdConfig to the config-write mkdir (FAFF-1321) ([#1150](https://github.com/shftwst/faff/issues/1150)) ([92d1fc5](https://github.com/shftwst/faff/commit/92d1fc525813de46adc08422ce09dfedba932df5))
* **config:** refuse --absolute on the config sub-verbs that do not honour it (FAFF-1317) ([#1144](https://github.com/shftwst/faff/issues/1144)) ([a6b0051](https://github.com/shftwst/faff/commit/a6b0051fe7c43f3e5641bbba19a3ad39fbc1aec1))
* **dod-classify:** keep a scenario's fenced example in one unit (FAFF-1205) ([#1146](https://github.com/shftwst/faff/issues/1146)) ([ff42c62](https://github.com/shftwst/faff/commit/ff42c62835984647afcbe50c9bace43f538b9d19))
* **economics:** --by breakdowns read effectiveEnv, not the ambient session (FAFF-1380) ([#1133](https://github.com/shftwst/faff/issues/1133)) ([6190f60](https://github.com/shftwst/faff/commit/6190f607d188345ba79c47ec46c98e768911a822))
* **evidence:** hash evidence and custody leaves through one no-follow descriptor read (FAFF-1400) ([#1125](https://github.com/shftwst/faff/issues/1125)) ([8f35ba8](https://github.com/shftwst/faff/commit/8f35ba8898c5c34d85d7fb455fa7416d532164af))
* **evidence:** obligation 6 returns evidence digests, not bodies (FAFF-1397) ([#1124](https://github.com/shftwst/faff/issues/1124)) ([61e84b1](https://github.com/shftwst/faff/commit/61e84b136bb647cc82d6f868e475a39bb000e162))
* **faff-graft:** holdout skips on judged_count==0 alone, not AND integration_count==0 (FAFF-1363) ([#1131](https://github.com/shftwst/faff/issues/1131)) ([96a260f](https://github.com/shftwst/faff/commit/96a260fb726c4786e65ed3219b5c5ca9319c3b46))
* **gitignore-ensure:** --local resolves info/exclude through git, so it works in a linked worktree ([#1128](https://github.com/shftwst/faff/issues/1128)) ([7ebccad](https://github.com/shftwst/faff/commit/7ebccad99f1b684db6bd4966e2756fb8bb7ef353))
* **gitignore-ensure:** detect and warn when a carve-out negation is shadowed in the written .faff/.gitignore ([#1130](https://github.com/shftwst/faff/issues/1130)) ([e264ac7](https://github.com/shftwst/faff/commit/e264ac77778d7791172949c2ccaccb9629f090e8))
* **lights-out:** the mint reports a refused ledger write and leaves no run dir behind (FAFF-1306) ([#1141](https://github.com/shftwst/faff/issues/1141)) ([291af23](https://github.com/shftwst/faff/commit/291af234bd164d945332c67b68ad9861d237451b))
* **merge-gate:** interpolate the run's resolved level in the unasserted-refuse refusal (FAFF-1374) ([#1126](https://github.com/shftwst/faff/issues/1126)) ([c03c4a1](https://github.com/shftwst/faff/commit/c03c4a1c10497f00a16ee8309e311f5262547bb5))
* **native-map:** predict left-in-place under --dry-run --force and suppress the paired directory notice (FAFF-1319) ([#1148](https://github.com/shftwst/faff/issues/1148)) ([aae4f81](https://github.com/shftwst/faff/commit/aae4f81d953654abab78db1f015918cd4cda0df1))
* **punt-scan:** read a wrapped Punt marker over its logical line (FAFF-1340) ([#1137](https://github.com/shftwst/faff/issues/1137)) ([281e4ab](https://github.com/shftwst/faff/commit/281e4abf96e40cb364c9dd6caed0ee1c3bb456ed))
* **punt-scan:** recognise a Punt marker written as a list item (FAFF-1351) ([#1136](https://github.com/shftwst/faff/issues/1136)) ([8bcd561](https://github.com/shftwst/faff/commit/8bcd56116e7742bc913fb203c222c8e9e5c470a3))
* **validate-adapters:** widen the hand-read guard to the whole .faff/config spelling class (FAFF-1322) ([#1143](https://github.com/shftwst/faff/issues/1143)) ([913a08d](https://github.com/shftwst/faff/commit/913a08db7a3d5a8e4fd7e61ce9ebfd22410d4bfc))

## [0.43.0](https://github.com/shftwst/faff/compare/faff--v0.42.0...faff--v0.43.0) (2026-10-24)


### Features

* **dod:** a DoD item checked by a test file or a module export goes to the test floor (FAFF-1360) ([#1098](https://github.com/shftwst/faff/issues/1098)) ([a0e443e](https://github.com/shftwst/faff/commit/a0e443e8a42807bc6bd500b13ef20270a0574922))
* **github-templates:** discover and parse GitHub-native issue templates (FAFF-1112) ([#1120](https://github.com/shftwst/faff/issues/1120)) ([8cebceb](https://github.com/shftwst/faff/commit/8cebceb498fd0a66dc731305bddfe89f06dd3468))
* **land:** move graft's bounded landing loop from prose into faff land (FAFF-1396) ([#1119](https://github.com/shftwst/faff/issues/1119)) ([a30b650](https://github.com/shftwst/faff/commit/a30b65040e3fded0a206d8d36807a1d3aab83cfc))


### Bug Fixes

* **beep-boop:** a shared directory alone is not a collision when specs name different files (FAFF-1393) ([#1114](https://github.com/shftwst/faff/issues/1114)) ([ed375a1](https://github.com/shftwst/faff/commit/ed375a14ceb9898b809c4d6b33199a0570198806))
* **decision-capture:** mint distinct ids for repeated consults in one run (FAFF-1394) ([#1117](https://github.com/shftwst/faff/issues/1117)) ([d78b320](https://github.com/shftwst/faff/commit/d78b32094e0f36ea6ced301abb5e72a779a60a2b))
* **decision-capture:** pair captures when the run is a path or the consult is a separate call (FAFF-1394) ([#1115](https://github.com/shftwst/faff/issues/1115)) ([2f5fae4](https://github.com/shftwst/faff/commit/2f5fae466e66618744523ea83c8ff64495787ce5))
* **doctor:** read faff hooks from both Claude settings files (FAFF-1295) ([#1116](https://github.com/shftwst/faff/issues/1116)) ([a0727c0](https://github.com/shftwst/faff/commit/a0727c036cc3a5693e8d8926668afaadf4f99cd2))
* **economics:** a resumed run's cost spans every epoch (FAFF-933) ([#1100](https://github.com/shftwst/faff/issues/1100)) ([d521b1a](https://github.com/shftwst/faff/commit/d521b1a033a180cf9ecb86ed6c9b98981311da70))
* **shadow-fidelity:** pin the map revision a result was produced under (FAFF-1194) ([#1118](https://github.com/shftwst/faff/issues/1118)) ([9fe39d8](https://github.com/shftwst/faff/commit/9fe39d8decb997662e5cd772b2d29113cdf5a1d5))


### Performance Improvements

* **gates:** drop three per-invocation costs from the local gate (FAFF-1383) ([#1106](https://github.com/shftwst/faff/issues/1106)) ([5317e62](https://github.com/shftwst/faff/commit/5317e629e10c2731171525a5b0cd58abbd680c93))
* **gates:** lazy-load CLI modules and pool test files one per process (FAFF-1382) ([#1104](https://github.com/shftwst/faff/issues/1104)) ([6289d8f](https://github.com/shftwst/faff/commit/6289d8fe7a516f2922c81a9ba47f96ec09b09a28))

## [0.42.0](https://github.com/shftwst/faff/compare/faff--v0.41.0...faff--v0.42.0) (2026-10-21)


### Features

* **commissaire:** add governor install and uninstall for a separate OS user on Linux (FAFF-1216) ([#1048](https://github.com/shftwst/faff/issues/1048)) ([7f5ae98](https://github.com/shftwst/faff/commit/7f5ae982a06455ddf0a7085be32f977d4452973a))
* **commissaire:** add governor pin, governor status and the identify operation (FAFF-1217) ([#1049](https://github.com/shftwst/faff/issues/1049)) ([a61e27d](https://github.com/shftwst/faff/commit/a61e27db8de109afe79e79c7fe1d023c31b8fd5a))
* **commissaire:** add trust-file TOML-subset parser + base-branch reader (FAFF-1210) ([#1040](https://github.com/shftwst/faff/issues/1040)) ([317df9b](https://github.com/shftwst/faff/commit/317df9b7bb6eff6f74f5e8552aa99af9195ed8af))
* **commissaire:** authenticate governor Unix-socket callers by peer credentials (FAFF-1211) ([#1041](https://github.com/shftwst/faff/issues/1041)) ([80536aa](https://github.com/shftwst/faff/commit/80536aadf028859e8a9b1597b738b35467c1b160))
* **commissaire:** publish facade v0.3 (conformed_to_contract) and move the external harness to ec676cfc (FAFF-1224) ([#1059](https://github.com/shftwst/faff/issues/1059)) ([a0b895a](https://github.com/shftwst/faff/commit/a0b895a4caf3604399025a4c0272f09826614930))
* **commissaire:** refuse unpinned grants when the trust file turns on strict mode (FAFF-1219) ([#1047](https://github.com/shftwst/faff/issues/1047)) ([77f2690](https://github.com/shftwst/faff/commit/77f26903cd376848c43fbd149fecf7e9b1a3942e))
* **commissaire:** request grants from the governor and fail closed when it cannot be reached (FAFF-1179) ([#1044](https://github.com/shftwst/faff/issues/1044)) ([ba8c778](https://github.com/shftwst/faff/commit/ba8c778fd9ba46f36847c1080a89317bc6aa4c5c))
* **commissaire:** run the governor as its own Fly app with a source-address allow list and pin --fly-app (FAFF-1181) ([#1051](https://github.com/shftwst/faff/issues/1051)) ([7758b1c](https://github.com/shftwst/faff/commit/7758b1c9eb26ab2b3b0876b428faf40390905588))
* **commissaire:** verify grants against the governor keys pinned in the trust file (FAFF-1178) ([#1045](https://github.com/shftwst/faff/issues/1045)) ([1dfff1a](https://github.com/shftwst/faff/commit/1dfff1a7889c3793ad7ccbe7599d7ea73031687d))
* **config-check:** warn when an ignore rule hides the committed parts of .faff/ (FAFF-1301) ([#1078](https://github.com/shftwst/faff/issues/1078)) ([ce6d0ff](https://github.com/shftwst/faff/commit/ce6d0ffd86dd762883577ff9a5b518a4390366ff))
* **config:** faff's config files live under .faff/ (FAFF-1302) ([#1080](https://github.com/shftwst/faff/issues/1080)) ([87417f6](https://github.com/shftwst/faff/commit/87417f605020fe1fc92f9f050d1dccdca16b5c2c))
* **effects:** validate each declared-effects record at write time (FAFF-1262) ([#1050](https://github.com/shftwst/faff/issues/1050)) ([f621294](https://github.com/shftwst/faff/commit/f6212944eaf232b75b6f9ade4d89990932e45d13))
* **evidence:** acceptance criteria carry the same ids in the spec, PR body and ac-checklist anchor (FAFF-1287) ([#1073](https://github.com/shftwst/faff/issues/1073)) ([3aee72d](https://github.com/shftwst/faff/commit/3aee72d57903c95476879541b4bea422f6d28624))
* **evidence:** close every event, effect and Commissaire payload and check it at the writer (FAFF-1260) ([#1062](https://github.com/shftwst/faff/issues/1062)) ([b76edaa](https://github.com/shftwst/faff/commit/b76edaa3082cccdb9fb99ca5b125b7c6e3777809))
* **evidence:** collate every spec-review round into a digest-checked comment (FAFF-1267) ([#1053](https://github.com/shftwst/faff/issues/1053)) ([35e2de2](https://github.com/shftwst/faff/commit/35e2de21a3d127467244dd8624d67352de3b6a51))
* **evidence:** holdout.json can carry an optional delegated[] list (FAFF-1342) ([#1088](https://github.com/shftwst/faff/issues/1088)) ([7407a04](https://github.com/shftwst/faff/commit/7407a04e4334423842ddb2c835e0e1c01377a098))
* **evidence:** let the v0.3 run-ledger schema accept free-form outcome_details entries (FAFF-1274) ([#1058](https://github.com/shftwst/faff/issues/1058)) ([893a4d8](https://github.com/shftwst/faff/commit/893a4d8d1ca3352daecf0df0f84dcb142a850786))
* **evidence:** publish the v0.3 evidence schemas and add faff evidence validate (FAFF-1256) ([#1052](https://github.com/shftwst/faff/issues/1052)) ([2695d5a](https://github.com/shftwst/faff/commit/2695d5af5b32588408bbc67ccd1a9cc68ceba650))
* **evidence:** record every code-review round and collate it into review-verdict.json (FAFF-1268) ([#1076](https://github.com/shftwst/faff/issues/1076)) ([205d4c1](https://github.com/shftwst/faff/commit/205d4c16d2ca3171bdc50062e1087f37ead21818))
* **evidence:** warn on non-conforming anchor evidence at mint and count the warnings (FAFF-1263) ([#1056](https://github.com/shftwst/faff/issues/1056)) ([c673119](https://github.com/shftwst/faff/commit/c67311985dee2a9f392082eae06c5e7635af872e))
* **evidence:** write graft's ac-checklist and review-verdict in the v0.3 shape (FAFF-1277) ([#1061](https://github.com/shftwst/faff/issues/1061)) ([a3f9d7d](https://github.com/shftwst/faff/commit/a3f9d7d00c2b387a29e7f969de8f7169b2971787))
* **gates:** discover test and lint runner files in script/, scripts/ and bin/ (FAFF-1269) ([#1063](https://github.com/shftwst/faff/issues/1063)) ([e04c5e3](https://github.com/shftwst/faff/commit/e04c5e3869e27583a8f72874c09d9212aa7dc6b9))
* **gh:** give the runner a GitHub identity separate from the human's (FAFF-1213) ([#1042](https://github.com/shftwst/faff/issues/1042)) ([b8a7a05](https://github.com/shftwst/faff/commit/b8a7a056c411b48407682b3688baad2d4ad966cd))
* **gitignore:** keep faff's ignore rules in .faff/.gitignore (FAFF-1299) ([#1074](https://github.com/shftwst/faff/issues/1074)) ([d4d9270](https://github.com/shftwst/faff/commit/d4d92708381ca6929d41a0c296becd3249b902bc))
* **governance-check:** judge PR anchors with the base commit's evidence validator (FAFF-1278) ([#1067](https://github.com/shftwst/faff/issues/1067)) ([4839e55](https://github.com/shftwst/faff/commit/4839e550e3e07a126fb7344c689ff688aca9728f))
* **holdout:** record what each holdout criterion tested and observed (FAFF-1259) ([#1054](https://github.com/shftwst/faff/issues/1054)) ([e1b6f4c](https://github.com/shftwst/faff/commit/e1b6f4c727905c0e5d2ff1a435077ebc74c710cb))
* **holdout:** the code-blind holdout judges only machine-checkable criteria (FAFF-1291) ([#1091](https://github.com/shftwst/faff/issues/1091)) ([05a42d5](https://github.com/shftwst/faff/commit/05a42d504beddeee7066efc2aeab5a6ac58b8aec))
* **judge-trail:** bound the per-round objection blob with a measured write-cap (FAFF-1132) ([#1092](https://github.com/shftwst/faff/issues/1092)) ([ba922f2](https://github.com/shftwst/faff/commit/ba922f214c3e46883020c6946c7c6cafa76a825d))
* **ledger:** version the run-state files and route run-ledger writes through one serialiser (FAFF-1258) ([#1055](https://github.com/shftwst/faff/issues/1055)) ([d506fed](https://github.com/shftwst/faff/commit/d506fed13729961d0425e9da281089c9753ed93e))
* **merge-gate:** make merge-gate, pr-create and branch-delete call Commissaire's grant verification (FAFF-1212) ([#1046](https://github.com/shftwst/faff/issues/1046)) ([ec00b4b](https://github.com/shftwst/faff/commit/ec00b4b05e149929fda4c9b8d4e6817b1cc93cdc))
* **resume-store:** a held build-review dialogue resumes at the stashed round (FAFF-1314) ([#1084](https://github.com/shftwst/faff/issues/1084)) ([f3a30b4](https://github.com/shftwst/faff/commit/f3a30b4c9077d276f9c8e3128ed8ab6887bff302))
* **review:** add one finding_id helper, reviewer finding fields and the title-stability eval (FAFF-1266) ([#1057](https://github.com/shftwst/faff/issues/1057)) ([10a8ece](https://github.com/shftwst/faff/commit/10a8ece4ad9a675c81fdead6fab8ccfaa447ca4b))
* **review:** carry finding ids from round to round (FAFF-1276) ([#1069](https://github.com/shftwst/faff/issues/1069)) ([78950b1](https://github.com/shftwst/faff/commit/78950b150f7054d9951ba03480c0d2be38a1f8d3))
* **review:** treat eval fixture files as test data, not shipped code (FAFF-1279) ([#1068](https://github.com/shftwst/faff/issues/1068)) ([551bf2e](https://github.com/shftwst/faff/commit/551bf2ebf8b1366177520fcbd4ae5ba00e096892))
* **templates:** committed template overrides live in .faff/templates/ (FAFF-1300) ([#1079](https://github.com/shftwst/faff/issues/1079)) ([4f2297e](https://github.com/shftwst/faff/commit/4f2297e78bbfced7b3c55070b26ba39236d006e4))


### Bug Fixes

* **bundle-recover:** take the run-ledger lock around the ledger restore (FAFF-1281) ([#1072](https://github.com/shftwst/faff/issues/1072)) ([fddd155](https://github.com/shftwst/faff/commit/fddd1554bb03bb1be34364229c5cae0a4155f5d0))
* **events:** the write core refuses an issue-scoped event with an empty issue (FAFF-1353) ([#1094](https://github.com/shftwst/faff/issues/1094)) ([abd6500](https://github.com/shftwst/faff/commit/abd6500977fee2987444efcc2e26d5f7ff3011d5))
* **evidence-readiness:** pin each writer's merge commit so a later PR naming the ticket cannot displace it (FAFF-1290) ([#1070](https://github.com/shftwst/faff/issues/1070)) ([aca0104](https://github.com/shftwst/faff/commit/aca0104e0442eb4485c2d7c873f9d9fbd5c0bb98))
* **gates:** default shard concurrency to a quarter of the shard count (FAFF-1356) ([#1095](https://github.com/shftwst/faff/issues/1095)) ([bf4010e](https://github.com/shftwst/faff/commit/bf4010ed406129353939b02a4c714244cb2243cb))
* **plugin:** shipped faff scripts end through process.exitCode, with a guard test (FAFF-1355) ([#1096](https://github.com/shftwst/faff/issues/1096)) ([f711e6b](https://github.com/shftwst/faff/commit/f711e6bf93900651713148a02ba6033608a6cde9))
* **run-ledger:** remove the run dir a refused mint created (FAFF-1280) ([#1071](https://github.com/shftwst/faff/issues/1071)) ([804b4c1](https://github.com/shftwst/faff/commit/804b4c19ced4bdda501c345166352c93a8d0ce57))
* **scripts:** restore the executable bit on link-skills.sh ([#1081](https://github.com/shftwst/faff/issues/1081)) ([9e028b5](https://github.com/shftwst/faff/commit/9e028b56f60b0a07aa7e4a69035685802326ab85))
* **spec-review:** a failed --backends-json read keeps an established pin capture (FAFF-1332) ([#1093](https://github.com/shftwst/faff/issues/1093)) ([cb1a9f1](https://github.com/shftwst/faff/commit/cb1a9f156fc04f6df211b64395f694bccc1d0dfb))
* **spec-review:** a no-lens round no longer clobbers the pin-capture marker (FAFF-1323) ([#1082](https://github.com/shftwst/faff/issues/1082)) ([ed09326](https://github.com/shftwst/faff/commit/ed09326fd44d2993faada3771c84d2eb9f080102))
* **spec-review:** adversarial depth follows configuration, not the L4 mint (FAFF-1343) ([#1089](https://github.com/shftwst/faff/issues/1089)) ([e86dd49](https://github.com/shftwst/faff/commit/e86dd495c9970887a7d7621a2e79b518ef2f5e74))
* **spec-review:** an unvouchable pin marker narrows the window to n (FAFF-1324) ([#1087](https://github.com/shftwst/faff/issues/1087)) ([3501de7](https://github.com/shftwst/faff/commit/3501de7f22c21f56a7bf464d51370ac1b201b391))

## [0.41.0](https://github.com/shftwst/faff/compare/faff--v0.40.0...faff--v0.41.0) (2026-10-10)


### Features

* **commissaire:** add the out-of-process governor server (FAFF-1177) ([#1025](https://github.com/shftwst/faff/issues/1025)) ([ea720f8](https://github.com/shftwst/faff/commit/ea720f84c11d39d6b8401f9ff9fde6f1ce7cbb8e))
* **commissaire:** conclude refuses unless every observed protected effect was granted (FAFF-1225) ([#1023](https://github.com/shftwst/faff/issues/1023)) ([1a0b261](https://github.com/shftwst/faff/commit/1a0b261dd27ebca751dddb2c56e2adb810a1c40b))
* **commissaire:** rename the conclude record kind to conformed_to_contract (FAFF-1221) ([#1022](https://github.com/shftwst/faff/issues/1022)) ([ec676cf](https://github.com/shftwst/faff/commit/ec676cfc468de9d7ca140cb0c08ec3b8ef1b196d))


### Bug Fixes

* **build-judge:** bind each ruling file to its finding so --admit cannot reuse a stale one (FAFF-1248) ([#1036](https://github.com/shftwst/faff/issues/1036)) ([6d25784](https://github.com/shftwst/faff/commit/6d25784f8e1ebdd0df4e21164c7035e762dc735c))
* **build-judge:** bound each judge dispatch with a resolved deadline and a spawn backstop (FAFF-1244) ([#1035](https://github.com/shftwst/faff/issues/1035)) ([a84dedb](https://github.com/shftwst/faff/commit/a84dedbe8abacafea04834c335108f73bf053859))
* **build-judge:** make --assemble budgeted and resumable so graft can chunk it under its 600s call (FAFF-1246) ([#1039](https://github.com/shftwst/faff/issues/1039)) ([def5747](https://github.com/shftwst/faff/commit/def57470179d2169b361b51b1863db97208894e6))
* **build-judge:** read graft.build_judge_retry_limit in-process, with the flag still winning (FAFF-1245) ([#1038](https://github.com/shftwst/faff/issues/1038)) ([d526d79](https://github.com/shftwst/faff/commit/d526d7986ceac3fc49f99c57d20db900cfbd97d8))
* **commissaire:** write governor key material with owner-only file permissions (FAFF-1195) ([#1019](https://github.com/shftwst/faff/issues/1019)) ([774b7ae](https://github.com/shftwst/faff/commit/774b7ae7826db5100fbcbf10dc91a5a833faf1fe))
* **eval:** give the refutation-spec cases a real DONE list and expect QA on 006 (FAFF-1243) ([#1034](https://github.com/shftwst/faff/issues/1034)) ([712ec35](https://github.com/shftwst/faff/commit/712ec358f99c6439f7757322bbcf6acc21c00272))
* **graft:** bracket the Step-9b In Review tracker-write on governed runs (FAFF-1242) ([#1029](https://github.com/shftwst/faff/issues/1029)) ([3861159](https://github.com/shftwst/faff/commit/3861159cbc8530c47b4f5ff8abc3dc7168f3f722))
* **review:** accept near-miss refuter and eval formats from non-Claude reviewers (FAFF-1222) ([#1024](https://github.com/shftwst/faff/issues/1024)) ([2e9117c](https://github.com/shftwst/faff/commit/2e9117c896deca9e470b7e8ee213e6cff6244ebf))
* **review:** cancel an abandoned backend's request so review-call exits once a fallback serves (FAFF-1239) ([#1032](https://github.com/shftwst/faff/issues/1032)) ([7bcbd8c](https://github.com/shftwst/faff/commit/7bcbd8c71307343d25b0bfd44ad57dda916c76e1))
* **review:** fail a refuter lens on a finding without a severity instead of dropping it (FAFF-1223) ([#1026](https://github.com/shftwst/faff/issues/1026)) ([c890f6d](https://github.com/shftwst/faff/commit/c890f6df88be20012ce4bb7dc68342d26438c6b1))
* **review:** record why a reviewer response was empty before deciding on a retry (FAFF-1228) ([#1037](https://github.com/shftwst/faff/issues/1037)) ([1f7b353](https://github.com/shftwst/faff/commit/1f7b3532c03833f6e7d5f338311235ebd0c3a737))
* **review:** reject wrong-lens and indented headings around a clean refuter affirmation (FAFF-1238) ([#1028](https://github.com/shftwst/faff/issues/1028)) ([8e48202](https://github.com/shftwst/faff/commit/8e48202b4492270590a349c3478c4d7fc7c58117))
* **spec-review:** route reject-approach by methodology severity, not lens name (FAFF-1204) ([#1033](https://github.com/shftwst/faff/issues/1033)) ([7265996](https://github.com/shftwst/faff/commit/726599618f022df3a481596ef554f983d2aa49e9))
* **spec-review:** stop a refuter's closing prose running on into the last objection field (FAFF-1240) ([#1030](https://github.com/shftwst/faff/issues/1030)) ([f33c812](https://github.com/shftwst/faff/commit/f33c8129879fb4096659040346ab494d7a10925f))

## [0.40.0](https://github.com/shftwst/faff/compare/faff--v0.39.0...faff--v0.40.0) (2026-10-06)


### Features

* **commissaire:** add shared typed identities, a result helper and a build manifest (FAFF-1180) ([#1012](https://github.com/shftwst/faff/issues/1012)) ([6ff75ee](https://github.com/shftwst/faff/commit/6ff75ee7c0b7b14708bc53e3cbbe9ec3b00c5600))
* **commissaire:** route the runner's governor reads through the facade (FAFF-1176) ([#1014](https://github.com/shftwst/faff/issues/1014)) ([3f823d6](https://github.com/shftwst/faff/commit/3f823d6b04d193ee879d59aeb21d2c5a7601f858))
* **config:** add a dispatch tree pairing model and effort per lane (FAFF-1197) ([#1008](https://github.com/shftwst/faff/issues/1008)) ([35dae0a](https://github.com/shftwst/faff/commit/35dae0a1fa5b72564081f9ad7dad44321cc863d5))
* **config:** add faff config unset to remove a key or subtree (FAFF-1201) ([#1011](https://github.com/shftwst/faff/issues/1011)) ([6d581f9](https://github.com/shftwst/faff/commit/6d581f95ccf2fc4adfee5ff599ece2725efaf756))
* **config:** resolve every dispatch site through faff dispatch resolve and remove the models and effort trees (FAFF-1198) ([#1017](https://github.com/shftwst/faff/issues/1017)) ([f9c5b7f](https://github.com/shftwst/faff/commit/f9c5b7f487be0eb2bb0b86b0e5e5217592d2a497))


### Bug Fixes

* **build-claim:** pin the default skew tolerance against an injected clock (FAFF-1208) ([#1016](https://github.com/shftwst/faff/issues/1016)) ([d6bf0d7](https://github.com/shftwst/faff/commit/d6bf0d747167e864e6d84b1cecdfc953516b9104))
* **FAFF-1200:** make the test suite pass on a macOS, Node 24, non-UTC host ([#1009](https://github.com/shftwst/faff/issues/1009)) ([d0577bc](https://github.com/shftwst/faff/commit/d0577bc6dfc1d4bc4288c3054b3ee9fd8bbbb492))

## [0.39.0](https://github.com/shftwst/faff/compare/faff--v0.38.0...faff--v0.39.0) (2026-10-05)


### Features

* **commissaire:** convert the Commissaire cluster to TypeScript and ship its emit (FAFF-1170) ([#996](https://github.com/shftwst/faff/issues/996)) ([7c80247](https://github.com/shftwst/faff/commit/7c80247d7f7c2e51db5dbae82413cd5cee6a413c))
* **commissaire:** publish facade v0.2 (unit_id) and move the external harness to --unit-id (FAFF-1175) ([#1005](https://github.com/shftwst/faff/issues/1005)) ([938acd7](https://github.com/shftwst/faff/commit/938acd7ef4ae949abc0f0547f7c2098ef1da9555))
* **commissaire:** rename the schema:3 envelope unit key issue to unit_id (FAFF-1167) ([#1003](https://github.com/shftwst/faff/issues/1003)) ([475c036](https://github.com/shftwst/faff/commit/475c0362aa2f67f8aef4ad0b13c618fe956bce78))
* **doctor:** report stale TypeScript emit as an exit-1 finding (FAFF-1172) ([#997](https://github.com/shftwst/faff/issues/997)) ([7143b8a](https://github.com/shftwst/faff/commit/7143b8a97e7e0d2be8bb9df6b991cc4af59877c6))
* **FAFF-588:** publish rung results and the first failure rung ([#1002](https://github.com/shftwst/faff/issues/1002)) ([fca6ac6](https://github.com/shftwst/faff/commit/fca6ac6c6df2e64f52ffd3baaa5e9ea73efcea3c))
* **FAFF-740:** connect the Phase 0 release claims to live evidence ([#1001](https://github.com/shftwst/faff/issues/1001)) ([8f9b5b0](https://github.com/shftwst/faff/commit/8f9b5b055418071d23e8df97d58371f700c2e7a8))
* **skills:** calibrate judgement skills to consequence for claude-opus-5-5 ([#993](https://github.com/shftwst/faff/issues/993)) ([1aecaf9](https://github.com/shftwst/faff/commit/1aecaf9ede6c5685acbe9f40af5f827793f6c82c))

## [0.38.0](https://github.com/shftwst/faff/compare/faff--v0.37.0...faff--v0.38.0) (2026-10-01)


### Features

* **FAFF-1153:** capture failing refuter output + stamp model/effort on eval reps ([#983](https://github.com/shftwst/faff/issues/983)) ([a76fce4](https://github.com/shftwst/faff/commit/a76fce42e39f773d364874f099a13e8825cc29d1))
* **FAFF-1158:** dispatch interactive build + adr producers as subagents ([#990](https://github.com/shftwst/faff/issues/990)) ([a2cc469](https://github.com/shftwst/faff/commit/a2cc4699b4af71994e92dd4a767b47fd8b43c38d))


### Bug Fixes

* **FAFF-1154:** recognise a clean-pass refutation when guard-clean prose follows the affirmation ([#989](https://github.com/shftwst/faff/issues/989)) ([1c880c2](https://github.com/shftwst/faff/commit/1c880c248e7b47a2100be1faabf4ab79e5eadae0))

## [0.37.0](https://github.com/shftwst/faff/compare/faff--v0.36.0...faff--v0.37.0) (2026-09-30)


### Features

* **FAFF-1155:** require ac-checklist + review-verdict at the per-PR anchor ([#984](https://github.com/shftwst/faff/issues/984)) ([b0af3dd](https://github.com/shftwst/faff/commit/b0af3dde141c558ad23061ffbb3476b82329cbec))
* **FAFF-1156:** validate a single PRD via faff prd validate &lt;container&gt; ([#986](https://github.com/shftwst/faff/issues/986)) ([0a4a42f](https://github.com/shftwst/faff/commit/0a4a42f2c646c02e363a3956eb4d8db17cc5f036))
* **FAFF-1157:** persist + anchor spec-review evidence (dispositions/refutations) ([#987](https://github.com/shftwst/faff/issues/987)) ([31ad46c](https://github.com/shftwst/faff/commit/31ad46cac6bd592fc8337e8a048db65f0169b2ed))

## [0.36.0](https://github.com/shftwst/faff/compare/faff--v0.35.0...faff--v0.36.0) (2026-09-28)


### Features

* **FAFF-1137:** bound sharded gate-ladder concurrency + harden two timing-fragile tests ([#969](https://github.com/shftwst/faff/issues/969)) ([304ae2e](https://github.com/shftwst/faff/commit/304ae2ec01038edc7a0ab2b429c27c19bc572d64))
* **FAFF-1139:** make beep-boop prep-queue drain foreground-to-terminal ([#975](https://github.com/shftwst/faff/issues/975)) ([2084139](https://github.com/shftwst/faff/commit/2084139b5bdf1bf8c93583c17adc8a42b928221e))
* **FAFF-1140:** fail closed on Commissaire admit failure for governance-required runs ([#974](https://github.com/shftwst/faff/issues/974)) ([32fd001](https://github.com/shftwst/faff/commit/32fd001fd8e3088ef84a45c72c3cf2c2c5f7abad))
* **FAFF-1143:** stop surfacing automation eligibility in interactive skills ([#971](https://github.com/shftwst/faff/issues/971)) ([f8a7e3e](https://github.com/shftwst/faff/commit/f8a7e3ee20ce680e5c554c485e0ca2e3b4532bf4))
* **FAFF-1146:** itemise review-verdict findings with severity/refutation/disposition/source/model ([#981](https://github.com/shftwst/faff/issues/981)) ([e65e03e](https://github.com/shftwst/faff/commit/e65e03e533fa7e52dab046d2497777b68b38ba44))
* **FAFF-1147:** record each verified criterion in ac-checklist.json alongside all_verified ([#976](https://github.com/shftwst/faff/issues/976)) ([b5eeb81](https://github.com/shftwst/faff/commit/b5eeb813955041ac9775a8995d8d308c0dafd9aa))


### Bug Fixes

* **FAFF-1117:** skip the flaky commissaire-bare-claude test on the macOS lane ([#979](https://github.com/shftwst/faff/issues/979)) ([545edc9](https://github.com/shftwst/faff/commit/545edc94319d635802abbb32ca3b1b6b63907c5d))
* **FAFF-1149:** stop the local gate ladder false-failing UNIT on scraped CI shell fragments ([#980](https://github.com/shftwst/faff/issues/980)) ([73333c0](https://github.com/shftwst/faff/commit/73333c004c4d74ec4084302573e953745f991378))

## [0.35.0](https://github.com/shftwst/faff/compare/faff--v0.34.0...faff--v0.35.0) (2026-09-27)


### Features

* **FAFF-1034:** promote the runner onto the Commissaire facade for the merge effect ([#945](https://github.com/shftwst/faff/issues/945)) ([9d1fade](https://github.com/shftwst/faff/commit/9d1fadef75298528b6fcbd7b80eafd5aff56dbb3))
* **FAFF-1040:** gate the code-blind holdout guarantee on capability facts, not the L4 label ([#943](https://github.com/shftwst/faff/issues/943)) ([4d58af3](https://github.com/shftwst/faff/commit/4d58af3140691597a96809e5dad1bdbd8e3810d3))
* **FAFF-1072:** gate admissibility and custody on run facts, not the L-level label ([#927](https://github.com/shftwst/faff/issues/927)) ([b0f4bbf](https://github.com/shftwst/faff/commit/b0f4bbff11fe61d1596fd6b72858de9d9dc05012))
* **FAFF-1073:** holdout-at-L3 feasibility spike — decision + reproducible measurement ([#936](https://github.com/shftwst/faff/issues/936)) ([1132773](https://github.com/shftwst/faff/commit/113277305093aa64aff88f1ee92626047d1a2fde))
* **FAFF-1077:** opt-in branch-stacking for dependents awaiting a dependency's PR sign-off ([#924](https://github.com/shftwst/faff/issues/924)) ([57fa922](https://github.com/shftwst/faff/commit/57fa922c37a6bcaf9f6e96b39f11bdf9fb86b1d0))
* **FAFF-1080:** support a functional team-set per repo, with cross-team blockers first-class ([#940](https://github.com/shftwst/faff/issues/940)) ([603b131](https://github.com/shftwst/faff/commit/603b13146eec0965ba506a3ab4b37fbfa729f75d))
* **FAFF-1081:** discover tracker-native issue templates in /faff-onboard ([#925](https://github.com/shftwst/faff/issues/925)) ([68f6351](https://github.com/shftwst/faff/commit/68f6351282b3b91e249b62aa57124cd1165716e4))
* **FAFF-1082:** discover repository rule files (.claude/rules/, CLAUDE.md) in conventions mine ([#938](https://github.com/shftwst/faff/issues/938)) ([a0b1742](https://github.com/shftwst/faff/commit/a0b17428e5405336cce40be6889eeb93b1bd1349))
* **FAFF-1083:** implement tier-1 native-template slot (jot/plot fill from the tracker) ([#928](https://github.com/shftwst/faff/issues/928)) ([78c1de5](https://github.com/shftwst/faff/commit/78c1de5c8bf53b908d8422b313eb157835f375ac))
* **FAFF-1085:** adr slot honours a repo-specific ADR template, defaults to Nygard ([#939](https://github.com/shftwst/faff/issues/939)) ([7b1dc97](https://github.com/shftwst/faff/commit/7b1dc97bf167189771ce8446a1ab2c2b66583413))
* **FAFF-1091:** configure control-label names per role (full name), not just a prefix ([#935](https://github.com/shftwst/faff/issues/935)) ([1f7a9d5](https://github.com/shftwst/faff/commit/1f7a9d5979293d343ead3ca22fb485a81d60b2e5))
* **FAFF-1103:** Tier-1 binding manifest schema + faff manifest validate ([#951](https://github.com/shftwst/faff/issues/951)) ([b69b576](https://github.com/shftwst/faff/commit/b69b576cd44037a8bbe20f2a2d8b7165dd8d4976))
* **FAFF-1104:** first per-runtime reflection adapter (Node SUT-cage bridge) ([#955](https://github.com/shftwst/faff/issues/955)) ([ae121e6](https://github.com/shftwst/faff/commit/ae121e68a62b349a33e7d345bd6953fb6af31a04))
* **FAFF-1105:** code-interface branch for the env slot (bridge provisioning mechanism) ([#959](https://github.com/shftwst/faff/issues/959)) ([d335b1f](https://github.com/shftwst/faff/commit/d335b1f13bd2bf71ba9e5ecc313376f8291df11c))
* **FAFF-1106:** teach the evaluator the session-RPC derivation convention ([#966](https://github.com/shftwst/faff/issues/966)) ([7639d6a](https://github.com/shftwst/faff/commit/7639d6a0e027ba965dc10e075c2de309d68773ad))
* **FAFF-1114:** self-heal a graft worktree whose git admin metadata was pruned out-of-band ([#946](https://github.com/shftwst/faff/issues/946)) ([5c8cab4](https://github.com/shftwst/faff/commit/5c8cab4f501e04d8017c1ec34a223a407b8a1a02))
* **FAFF-1115:** split the code-blind holdout into a build-start OFFER and a post-build RUN ([#947](https://github.com/shftwst/faff/issues/947)) ([302d2cc](https://github.com/shftwst/faff/commit/302d2cc82db463264f9a4df20aa2f1e1372050b0))
* **FAFF-1116:** capture sut_env_stood in the run ledger; redirect the merge floor to read it ([#949](https://github.com/shftwst/faff/issues/949)) ([554a0c3](https://github.com/shftwst/faff/commit/554a0c3949a3628c5b56eca23f536b1c5f27d8a1))
* **FAFF-1118:** PR-create chokepoint + close the merge-coupled branch-delete coattail ([#948](https://github.com/shftwst/faff/issues/948)) ([e2d49d0](https://github.com/shftwst/faff/commit/e2d49d099769f49949e67dc20d1a69bbe0e7dd98))
* **FAFF-1119:** governed records for push, label, ADR/PRDR, worktree-prune ([#950](https://github.com/shftwst/faff/issues/950)) ([af256e4](https://github.com/shftwst/faff/commit/af256e476ba2db793eb364a56554831d5134cc3a))
* **FAFF-1120:** governed tracker-write record + settle the status-set anti-pattern ([#953](https://github.com/shftwst/faff/issues/953)) ([368b5de](https://github.com/shftwst/faff/commit/368b5defd8a961ca3c7d9c48e4c300323183e08f))
* **FAFF-1128:** per-request timeout for the Node reflection bridge ([#961](https://github.com/shftwst/faff/issues/961)) ([1668d46](https://github.com/shftwst/faff/commit/1668d4631214355c1728285e4e8ef9976a902dda))
* **FAFF-1131:** judge-trail retains per-round objection history ([#963](https://github.com/shftwst/faff/issues/963)) ([0a640d9](https://github.com/shftwst/faff/commit/0a640d981d5f72f57c24c751abdcf4569f9da59b))
* **FAFF-731:** fan the refutation-spec eval into four independent lens passes ([#941](https://github.com/shftwst/faff/issues/941)) ([5a0e494](https://github.com/shftwst/faff/commit/5a0e494eeb1231b46b5e0c22377df8046088a81e))


### Bug Fixes

* **FAFF-1002:** shard the local UNIT rung so faff gates run fits a foreground turn ([#887](https://github.com/shftwst/faff/issues/887)) ([ca36eb3](https://github.com/shftwst/faff/commit/ca36eb3a597198c2ce0424d73d50253f4049d291))
* **FAFF-1007:** case-back the park-reconsider-classification grader (designed → covered) ([#932](https://github.com/shftwst/faff/issues/932)) ([a2354ab](https://github.com/shftwst/faff/commit/a2354abbce8a9804a3a539ad01c0c56bbfa11609))
* **FAFF-1056:** tolerate severity-less refuter sections, reclassify residual parse fault as model-transient ([#952](https://github.com/shftwst/faff/issues/952)) ([b5c0154](https://github.com/shftwst/faff/commit/b5c01548bef7deb809160bde8dae87f21dee62c0))
* **FAFF-1075:** thread the adversarial backend chain into build-judge-evidence --assemble ([#931](https://github.com/shftwst/faff/issues/931)) ([56b904f](https://github.com/shftwst/faff/commit/56b904f527258deaa4a988f4337199cedf095373))
* **FAFF-1078:** non-blocking Punt tag + routing narrowing so a deferred Punt stops forcing needs-decision-first ([#957](https://github.com/shftwst/faff/issues/957)) ([d6fe559](https://github.com/shftwst/faff/commit/d6fe559048cf8b4123ed91923d1f1e47118a7e7b))
* **FAFF-1092:** retire the faff-repeat-parked control-label (keep the repeat-parked verdict) ([#930](https://github.com/shftwst/faff/issues/930)) ([af54c4a](https://github.com/shftwst/faff/commit/af54c4abe89cbc8bd8bf86de818f7971fa37c26e))
* **FAFF-1095:** case-back the prd-readiness grader (designed → covered) ([#933](https://github.com/shftwst/faff/issues/933)) ([3a23717](https://github.com/shftwst/faff/commit/3a2371763a33b7703f537095a4c49b73cf7a504c))
* **FAFF-1096:** scope inflightcheck to the session that wrote the marker ([#958](https://github.com/shftwst/faff/issues/958)) ([583e632](https://github.com/shftwst/faff/commit/583e632d4e876e553e575a6e3f283c88649e3104))
* **FAFF-1097:** retire the automation-hold label; eligibility is a single automate label ([#934](https://github.com/shftwst/faff/issues/934)) ([d9a290d](https://github.com/shftwst/faff/commit/d9a290dce3366db0fd5c90d6f6be0e5236a6b757))
* **FAFF-1099:** move MinIO env images off the quay.io 401 wall to the Chainguard mirror ([#942](https://github.com/shftwst/faff/issues/942)) ([9e5230a](https://github.com/shftwst/faff/commit/9e5230ae27b4fe68773a62578de527a6e195cfb6))
* **FAFF-1117:** full-history checkout on validate-macos so the impure test's in-test git unshallow never fires ([#962](https://github.com/shftwst/faff/issues/962)) ([5aa3b4f](https://github.com/shftwst/faff/commit/5aa3b4f3c62e1817810ba5dfd5452e6fe5cab42c))
* **FAFF-1126:** record-outcome targets the named run dir + refuses a non-admitted outcome ([#960](https://github.com/shftwst/faff/issues/960)) ([170b415](https://github.com/shftwst/faff/commit/170b415f01cf6501767ba815cef5b9499c4df6b7))
* **FAFF-1130:** require --title in faff pr-create; graft Step-9b always supplies it ([#965](https://github.com/shftwst/faff/issues/965)) ([bf3b98e](https://github.com/shftwst/faff/commit/bf3b98e7d33b320720d3d40f99af5254db309053))
* **FAFF-1133:** gate verification-axis unattended on L3, not any level ([#964](https://github.com/shftwst/faff/issues/964)) ([4831b98](https://github.com/shftwst/faff/commit/4831b982bd3c3fb5a2724d6160d48e910359728a))

## [0.34.0](https://github.com/shftwst/faff/compare/faff--v0.33.0...faff--v0.34.0) (2026-09-21)


### Features

* **FAFF-1015:** commissaire audit anchor — Commissaire-native per-issue anchor mint ([#919](https://github.com/shftwst/faff/issues/919)) ([dac76f8](https://github.com/shftwst/faff/commit/dac76f8a0a576753af189f200240a96e69151780))
* **FAFF-1028:** detect off-ledger landed merges the declared-effects ledger can't see ([#902](https://github.com/shftwst/faff/issues/902)) ([2303a40](https://github.com/shftwst/faff/commit/2303a408b34e7bf6d85fc2c4521610303c2ebe80))
* **FAFF-1041:** discover repo conventions from standards docs + git history ([#895](https://github.com/shftwst/faff/issues/895)) ([50c658c](https://github.com/shftwst/faff/commit/50c658c0501b04c33ef990ec60f7dae72cfb19e2))
* **FAFF-1048:** configurable superseded-ADR location via tracking.adr_superseded_docs_path ([#903](https://github.com/shftwst/faff/issues/903)) ([2eb8a7f](https://github.com/shftwst/faff/commit/2eb8a7f50300b79c3dd82f075d068dda5c029da3))
* **FAFF-1051:** declare the diff kind so the context trim stops truncating prose inputs ([#901](https://github.com/shftwst/faff/issues/901)) ([12ed94f](https://github.com/shftwst/faff/commit/12ed94f8b626f1dd8eb3a6cacbf5457a187a7d65))
* **FAFF-1052:** make spec-review round-1 pin capture non-silent, asserted, and fail-safe ([#921](https://github.com/shftwst/faff/issues/921)) ([af1a6e1](https://github.com/shftwst/faff/commit/af1a6e134bbc106d0a4c81acf3f24f0afc056a5a))
* **FAFF-1054:** configurable prime-then-parallel spec-review dispatch + per-lens deadline ([#906](https://github.com/shftwst/faff/issues/906)) ([7d0815a](https://github.com/shftwst/faff/commit/7d0815a27348c7ee21a781a30a4de302eb2d33b5))
* **FAFF-1058:** controllable adversarial-review trimming — prose never trims; code_review toggle ([#904](https://github.com/shftwst/faff/issues/904)) ([d37508e](https://github.com/shftwst/faff/commit/d37508ece5f84d2f26de8df718a9f2f5b0da44e5))
* **FAFF-1061:** opt-in interactive high-assurance verification ([#914](https://github.com/shftwst/faff/issues/914)) ([fce4c72](https://github.com/shftwst/faff/commit/fce4c722fcc9de8e4195e2814c727fd8791fcfd3))
* **FAFF-1062:** --local targeting for config/gitignore/hooks writers ([#905](https://github.com/shftwst/faff/issues/905)) ([0663555](https://github.com/shftwst/faff/commit/0663555055b9e90d0d08f2f12192d64c7b5e9238))
* **FAFF-1063:** opt-in local mode for faff-onboard ([#908](https://github.com/shftwst/faff/issues/908)) ([677007f](https://github.com/shftwst/faff/commit/677007f92a523b66b8eeb13882e71591d1c7e91d))
* **FAFF-1064:** build-claim on-box under bundle_store (pluggable claim transport) ([#913](https://github.com/shftwst/faff/issues/913)) ([7353f45](https://github.com/shftwst/faff/commit/7353f45942c261605db5125eac40304ce7c05582))
* **FAFF-1068:** persist the .faff/conventions.json conventions cache ([#916](https://github.com/shftwst/faff/issues/916)) ([eea5f52](https://github.com/shftwst/faff/commit/eea5f52012502d651da6758696adb484aa2ee852))
* **FAFF-1069:** synonym-tolerant record-location scan + onboard offer ([#918](https://github.com/shftwst/faff/issues/918)) ([3b806ef](https://github.com/shftwst/faff/commit/3b806ef5fefe07e189806f70540c300f54b598fa))
* **FAFF-931:** register the spec-review judge's weighing as a first-class eval seam ([#899](https://github.com/shftwst/faff/issues/899)) ([bcec063](https://github.com/shftwst/faff/commit/bcec0633994f50d18cf57ad3f55f040989782a09))
* **FAFF-966:** mint the events.jsonl genesis atomically at every run-dir seam ([#900](https://github.com/shftwst/faff/issues/900)) ([97daf85](https://github.com/shftwst/faff/commit/97daf854b7a90e0bf1a8944017ed9ef837c7410b))
* **FAFF-996:** autonomous adjudication of a build-review critical — bounded reviewer↔author round-trip, judge final say ([#909](https://github.com/shftwst/faff/issues/909)) ([e9e4278](https://github.com/shftwst/faff/commit/e9e42782dffae598af82f5c12b896e30ace89d99))


### Bug Fixes

* **FAFF-1045:** use Object.hasOwn, not `in`, in runcheck.js's completeness predicate ([#911](https://github.com/shftwst/faff/issues/911)) ([519d6dd](https://github.com/shftwst/faff/commit/519d6dd2c6251045d2f519afed882576827b8240))
* **FAFF-1046:** drop the jq dependency from setup-worktree.sh hook mode ([#897](https://github.com/shftwst/faff/issues/897)) ([5d83f6d](https://github.com/shftwst/faff/commit/5d83f6d78ec0ebf15318e84a62ebf7a04e213153))
* **FAFF-1047:** guard governance-check discover step against the FAFF-1038 errexit-abort shape ([#907](https://github.com/shftwst/faff/issues/907)) ([3a1c9f6](https://github.com/shftwst/faff/commit/3a1c9f640929277658c35d69ff349f6cec4e8a0a))
* **FAFF-1049:** validate-macos per-file loop names a pre-first-test hang and fails fast ([#920](https://github.com/shftwst/faff/issues/920)) ([6647f57](https://github.com/shftwst/faff/commit/6647f57ce7635566b5bcd6f26371d2ce25808de8))
* **FAFF-1050:** widen ci-triage origin to consider a check's recent history on main ([#923](https://github.com/shftwst/faff/issues/923)) ([4a7a1f9](https://github.com/shftwst/faff/commit/4a7a1f99235c65af71309f241eb2c2e17c34a067))
* **FAFF-1053:** normalise a clean refutation preceded by any preamble ([#910](https://github.com/shftwst/faff/issues/910)) ([85834cf](https://github.com/shftwst/faff/commit/85834cf4a23ecf99a7210e4fa11d5a9a9f15bc73))
* **FAFF-1055:** anchor SYNTAX_CLAIM_RE and remove the all-JS-files auto-refute fallback ([#922](https://github.com/shftwst/faff/issues/922)) ([da31d55](https://github.com/shftwst/faff/commit/da31d55fe06b29a6321318ee1db939c94adab455))
* **FAFF-1066:** review-call.mjs --no-trim emits a stderr note confirming untrimmed mode ([#912](https://github.com/shftwst/faff/issues/912)) ([b5c49bf](https://github.com/shftwst/faff/commit/b5c49bf9f3012574185da61a369b4f585c668cf3))
* **FAFF-939:** gate the standalone self-mint on a non-refuse run-start verdict ([#915](https://github.com/shftwst/faff/issues/915)) ([05b8f5c](https://github.com/shftwst/faff/commit/05b8f5c963b642a11049cdd6bdb8774ba5b3c95b))
* **FAFF-997:** surface a failing member's captured output in the regions selftest driver ([#894](https://github.com/shftwst/faff/issues/894)) ([f17b046](https://github.com/shftwst/faff/commit/f17b0464741cefc2c6b62dd8042e1b9d73c1a162))

## [0.33.0](https://github.com/shftwst/faff/compare/faff--v0.32.0...faff--v0.33.0) (2026-09-15)


### Features

* **FAFF-1039:** size the review payload to the primary backend's context window ([#892](https://github.com/shftwst/faff/issues/892)) ([ae38041](https://github.com/shftwst/faff/commit/ae38041b8c9d5962217676d96e5daaf02e5cd738))
* **FAFF-1042:** make superseded ADRs relocatable to a superseded/ dir ([#888](https://github.com/shftwst/faff/issues/888)) ([7c2c2af](https://github.com/shftwst/faff/commit/7c2c2af88a8895cf09bdebc9065d641b35622e8d))
* **FAFF-1044:** make the control-label prefix configurable ([#882](https://github.com/shftwst/faff/issues/882)) ([2962fd3](https://github.com/shftwst/faff/commit/2962fd3fefae9f70a649dce0d3ff4455ee60a6a1))


### Bug Fixes

* **FAFF-1024:** drain-gate the run-ledger owner-flip on record-outcome ([#883](https://github.com/shftwst/faff/issues/883)) ([39a3f0b](https://github.com/shftwst/faff/commit/39a3f0bd876907ac7dc5bb257f20d581c2ccd8c4))
* **FAFF-1029:** fold same-turn Stop firings to one observation ([#886](https://github.com/shftwst/faff/issues/886)) ([9aca33a](https://github.com/shftwst/faff/commit/9aca33a0afba0499996d42dfb6b6582cd2617238))
* **FAFF-1035:** bound every CI job with timeout-minutes and guard the omission ([#884](https://github.com/shftwst/faff/issues/884)) ([d1c449d](https://github.com/shftwst/faff/commit/d1c449d70a447f87bcf532c210efd5680c09d4ba))
* **FAFF-1038:** keep the validate-macos test-count guard reachable when node dies before the TAP summary ([#889](https://github.com/shftwst/faff/issues/889)) ([86c66db](https://github.com/shftwst/faff/commit/86c66db2ff0101e100c0bc1866c9a725651962bb))

## [0.32.0](https://github.com/shftwst/faff/compare/faff--v0.31.0...faff--v0.32.0) (2026-09-13)


### Features

* **FAFF-1000:** build the Commissaire facade to depth (verdict conclude + audit seal + audit export) ([#862](https://github.com/shftwst/faff/issues/862)) ([714c113](https://github.com/shftwst/faff/commit/714c113b67d9d60e2bc7453516905e39dbf543e0))
* **FAFF-1001:** reorder Step 9b to anchor before opening the PR ([#859](https://github.com/shftwst/faff/issues/859)) ([134e975](https://github.com/shftwst/faff/commit/134e97520cce2b95bd3d4d2fc7f7a77161f5e18e))
* **FAFF-1004:** fail-closed the anchor-before-PR order lint on a renamed/absent Step 9b heading ([#860](https://github.com/shftwst/faff/issues/860)) ([3c12169](https://github.com/shftwst/faff/commit/3c12169783871fa2391a4ddd670aa94af1d005b0))
* **FAFF-1005:** lint a broad error-swallow adjacent to the Step 9b anchor commit ([#869](https://github.com/shftwst/faff/issues/869)) ([b28dbe0](https://github.com/shftwst/faff/commit/b28dbe07c3a6ad131e72aeb8bad0a3af7f0c1afd))
* **FAFF-1008:** harden Commissaire verdict conclude (ledger-derived revision, pk_fingerprint cross-check, no-evidence detail) ([#866](https://github.com/shftwst/faff/issues/866)) ([8495c70](https://github.com/shftwst/faff/commit/8495c708cc17c1793fec2896923ec7c2e990b3da))
* **FAFF-1012:** merge-gate self-declares the merge effect it performs ([#871](https://github.com/shftwst/faff/issues/871)) ([fc95e8c](https://github.com/shftwst/faff/commit/fc95e8c68a721a249a8f762aa6133e1763240888))
* **FAFF-1013:** require an explicit --execute or --check-only on faff merge-gate ([#872](https://github.com/shftwst/faff/issues/872)) ([3910417](https://github.com/shftwst/faff/commit/3910417c4086e76c0e68e29cee84fa5f9c3ea71d))
* **FAFF-1018:** --attested-by operator-attestation seam for the bare Claude Code capture ([#875](https://github.com/shftwst/faff/issues/875)) ([32fd2e9](https://github.com/shftwst/faff/commit/32fd2e941b27b3cd5a2f975b973e73ad25fee27a))
* **FAFF-1027:** add the rechecked axis so the lights-out banner stops overstating enforced ([#881](https://github.com/shftwst/faff/issues/881)) ([db95d23](https://github.com/shftwst/faff/commit/db95d23a8a0ae05a3bbe0f0c1cb5cc93c1575b35))
* **FAFF-360:** CI-provable harness for the bare Claude Code Commissaire consumer ([#874](https://github.com/shftwst/faff/issues/874)) ([84f378d](https://github.com/shftwst/faff/commit/84f378dcbde436830b996cc9abfcae8d16e67f33))
* **FAFF-913:** surface governance-check failures as sanitized GitHub Actions annotations ([#856](https://github.com/shftwst/faff/issues/856)) ([7df1b97](https://github.com/shftwst/faff/commit/7df1b973068eec687d48900b7cf0037c4f9588fe))
* **FAFF-928:** retain raw adversarial-review response bodies (per lens / backend / round) ([#852](https://github.com/shftwst/faff/issues/852)) ([ceda956](https://github.com/shftwst/faff/commit/ceda956040a8ca6d8edfef1dd5a6f4d7e2b646e9))
* **FAFF-959:** add spec-judge-evidence --restamp seam for per-proposition pre_ruling_* re-stamp ([#848](https://github.com/shftwst/faff/issues/848)) ([65724b7](https://github.com/shftwst/faff/commit/65724b7ac6d4b10fdf46e33e7080efa29fd239bc))
* **FAFF-976:** anchor the public Commissaire key so the merge chokepoint verifies from a committed anchor ([#864](https://github.com/shftwst/faff/issues/864)) ([ebc00ee](https://github.com/shftwst/faff/commit/ebc00ee7348a6c5e9794c90fd0cefa186c2529ef))
* **FAFF-979:** lock-pin the Commissaire request-decision ledger snapshot (close the TOCTOU) ([#865](https://github.com/shftwst/faff/issues/865)) ([27e5db6](https://github.com/shftwst/faff/commit/27e5db602a1184eb6afa8996e100ee9f8d471637))
* **FAFF-987:** shard the node:test suite into a 4-way matrixed unit job ([#857](https://github.com/shftwst/faff/issues/857)) ([158e76c](https://github.com/shftwst/faff/commit/158e76c4f350bd503ee64ee17bda1c8850937561))
* **FAFF-990:** a truncated refuter objection holds and retries, not parks as config-fault ([#868](https://github.com/shftwst/faff/issues/868)) ([73ea68f](https://github.com/shftwst/faff/commit/73ea68f5167ab288a3de9c989dfa46b0f903fa77))
* **FAFF-992:** scoped classified park record + park-versus-hold boundary ([#863](https://github.com/shftwst/faff/issues/863)) ([5d8d8f7](https://github.com/shftwst/faff/commit/5d8d8f7346917a5a6069bb0349b8bc42bb0c11bf))
* **FAFF-993:** autonomous re-entry + the shared git-only Unpark contract ([#867](https://github.com/shftwst/faff/issues/867)) ([d197d1f](https://github.com/shftwst/faff/commit/d197d1f9db944a5faef0ec14786f56c5089b2a2f))
* **FAFF-994:** durable spec-review judgement trail (judge-trail mint/judge-history + audit second source) ([#850](https://github.com/shftwst/faff/issues/850)) ([1515b7b](https://github.com/shftwst/faff/commit/1515b7b7cb086f3c84f77da0bf925e7c7b8bed7f))
* **FAFF-998:** spec-review lenses defer to human ratifications in tracker comments ([#861](https://github.com/shftwst/faff/issues/861)) ([4a08fcb](https://github.com/shftwst/faff/commit/4a08fcb70531a2eeb43faf422a52c936d97ad7fa))
* **FAFF-999:** promote Commissaire to a standalone commissaire CLI ([#858](https://github.com/shftwst/faff/issues/858)) ([43a4806](https://github.com/shftwst/faff/commit/43a4806e52f87aa97329577efd8d550d7640e2c8))
* **review-bench:** --reasoning-extra passthrough + adversarial backend tuning ([#845](https://github.com/shftwst/faff/issues/845)) ([c9e92d2](https://github.com/shftwst/faff/commit/c9e92d25a74837817f366c6c93de6daf8fd012df))


### Bug Fixes

* **FAFF-1009:** wire the seven un-wired decision-capture kernels in two tiers ([#870](https://github.com/shftwst/faff/issues/870)) ([c5e6bc1](https://github.com/shftwst/faff/commit/c5e6bc1e329480caeaab9b3f3a27e04344a07d51))
* **FAFF-1014:** make the capture-wiring lint order-aware ([#873](https://github.com/shftwst/faff/issues/873)) ([fd1e978](https://github.com/shftwst/faff/commit/fd1e9788a44860ee8804bdb775e33fb5dfd3f057))
* **FAFF-1023:** honour LiteLLM-style namespace wildcards in the model-served preflight ([#877](https://github.com/shftwst/faff/issues/877)) ([bdcbefc](https://github.com/shftwst/faff/commit/bdcbefca53dc89788fd01acb8c087135c094a550))
* **FAFF-1031:** pull MinIO from quay.io, Docker Hub went auth-only ([#879](https://github.com/shftwst/faff/issues/879)) ([e5a3a68](https://github.com/shftwst/faff/commit/e5a3a68fb4cede95bee2f95fe7aa9faa0e7ed295))
* **FAFF-927:** accept a clean refutation under any single decorative header ([#855](https://github.com/shftwst/faff/issues/855)) ([1f99afd](https://github.com/shftwst/faff/commit/1f99afdb2a2cedc1b43d75702577a8efcc7abfb1))
* **FAFF-981:** classify rung stdout overflow on exit status, not errored ([#851](https://github.com/shftwst/faff/issues/851)) ([acb8a28](https://github.com/shftwst/faff/commit/acb8a284c8dc1ce0807b165ca79909dc17eac759))
* **FAFF-984:** configurable UNIT rung timeout + distinct timed-out classification ([#849](https://github.com/shftwst/faff/issues/849)) ([e56c7cf](https://github.com/shftwst/faff/commit/e56c7cfc7e84e9402ed131c05eaa24280986903e))
* **FAFF-989:** emit and join the decision-capture-action marker at runtime ([#846](https://github.com/shftwst/faff/issues/846)) ([e5b1edd](https://github.com/shftwst/faff/commit/e5b1edd19f4d8114e5c75d7af9804d304d664489))
* **FAFF-995:** judge-aware L4 infosec floor — veto only on a post-judge standing infosec major ([#854](https://github.com/shftwst/faff/issues/854)) ([f788125](https://github.com/shftwst/faff/commit/f788125ce18d9d52c3c16062ff8a15ca147c0c57))
* resolve the spec-review refuter brief case-insensitively ([#878](https://github.com/shftwst/faff/issues/878)) ([43c7e1a](https://github.com/shftwst/faff/commit/43c7e1a4803ac1f40db91b37166a9c9609898468))

## [0.31.0](https://github.com/shftwst/faff/compare/faff--v0.30.0...faff--v0.31.0) (2026-09-03)


### Features

* **FAFF-822:** bank the nine-scenario Phase 0 reference matrix + common scenario record ([#840](https://github.com/shftwst/faff/issues/840)) ([e2df151](https://github.com/shftwst/faff/commit/e2df151ab013c1639eba4911c2f2820be76f98e1))
* **FAFF-971:** decouple the review-verdict eval loader slice from spec-review ([#841](https://github.com/shftwst/faff/issues/841)) ([15d98bd](https://github.com/shftwst/faff/commit/15d98bdd2c2d593a799ab3e30996c223e6f32bb6))


### Bug Fixes

* **FAFF-924:** split governance-check binary resolution into condition-gated steps ([#842](https://github.com/shftwst/faff/issues/842)) ([a77a606](https://github.com/shftwst/faff/commit/a77a60684035a676a5f5a1fc2699d328243ce2ab))
* sentry key + spark-qwen host + spark api_key_env ([#844](https://github.com/shftwst/faff/issues/844)) ([8849fb8](https://github.com/shftwst/faff/commit/8849fb88b50cc74d4cbbc8ca698d20c15fb44084))

## [0.30.0](https://github.com/shftwst/faff/compare/faff--v0.29.0...faff--v0.30.0) (2026-09-03)


### Features

* **FAFF-986:** allow reasoning_extra to carry custom_params (Qwen thinking_budget) ([#837](https://github.com/shftwst/faff/issues/837)) ([9f7e5c7](https://github.com/shftwst/faff/commit/9f7e5c7ffd8dcf0bd8185a0910921876d52a6c3e))

## [0.29.0](https://github.com/shftwst/faff/compare/faff--v0.28.0...faff--v0.29.0) (2026-09-03)


### Features

* **FAFF-977:** expose secret-free commissaire audit verify replay ([#834](https://github.com/shftwst/faff/issues/834)) ([5e9eafa](https://github.com/shftwst/faff/commit/5e9eafabae87abe19470fbbcbfdac8649e4ca0e9))
* **FAFF-980:** re-group the Commissaire facade CLI to the noun-verb object grammar ([#835](https://github.com/shftwst/faff/issues/835)) ([72f3138](https://github.com/shftwst/faff/commit/72f31389c21ef211fb7def1f6d8f8618ddb03d58))


### Bug Fixes

* **FAFF-967:** name-and-forbid the invented deferred-recoverable PRDR state ([#831](https://github.com/shftwst/faff/issues/831)) ([9e26b73](https://github.com/shftwst/faff/commit/9e26b73d73c3d7be1d62e923890911340ebe2e7c))
* **FAFF-972:** wire max_tokens into the spec-review judge dispatch ([#833](https://github.com/shftwst/faff/issues/833)) ([f706dbe](https://github.com/shftwst/faff/commit/f706dbe4831329053d6bcbbc8fee4364927c4bdc))
* **FAFF-978:** harden the Commissaire facade (admit idempotency, authoritative-PK auth leg, revocation, reconcile flag) ([#828](https://github.com/shftwst/faff/issues/828)) ([d0bec16](https://github.com/shftwst/faff/commit/d0bec165693a853e562b094c8c184b971b554c3b))

## [0.28.0](https://github.com/shftwst/faff/compare/faff--v0.27.0...faff--v0.28.0) (2026-09-02)


### Features

* **FAFF-828:** external Commissaire facade — schema:3 governed records, split-key auth, verb-3 protected-effect decisions ([#823](https://github.com/shftwst/faff/issues/823)) ([881f4a2](https://github.com/shftwst/faff/commit/881f4a2555aa919947ec7e52a15b093478ed8110))
* **FAFF-938:** deterministic parser for the spec-review refuter objection triple ([#826](https://github.com/shftwst/faff/issues/826)) ([f34856e](https://github.com/shftwst/faff/commit/f34856ed10c7afa0221daf689beddfb930500697))
* **FAFF-956:** deterministic in-kernel decision-capture across nine kernels ([#822](https://github.com/shftwst/faff/issues/822)) ([4ecf494](https://github.com/shftwst/faff/commit/4ecf49484c986fb047a4d99235c031676caff6ed))
* **FAFF-968:** give ADR promotion intent a git-only channel ([#830](https://github.com/shftwst/faff/issues/830)) ([8229c89](https://github.com/shftwst/faff/commit/8229c89bf9205417706291a3f8bf732796c53663))


### Bug Fixes

* **FAFF-923:** route acceptanceSection through the fence-aware shared scanner ([#827](https://github.com/shftwst/faff/issues/827)) ([24d7011](https://github.com/shftwst/faff/commit/24d7011e1841f9c529f001c5cea12d5cec34f2ad))
* **FAFF-965:** recognise capture/provenance in config check's known-key lint ([#825](https://github.com/shftwst/faff/issues/825)) ([dd349cb](https://github.com/shftwst/faff/commit/dd349cb0be3460fb334dc3ce5bf29b15a48b4824))
* **FAFF-973:** remove orphaned adversarial.spec_judge.keepgoing_bound config ([#829](https://github.com/shftwst/faff/issues/829)) ([69ea98a](https://github.com/shftwst/faff/commit/69ea98a26980332c8c47cb8c275ef81e70e6825e))

## [0.27.0](https://github.com/shftwst/faff/compare/faff--v0.26.0...faff--v0.27.0) (2026-09-02)


### Features

* **FAFF-607:** split the gateway into a kernel + six lane references ([#819](https://github.com/shftwst/faff/issues/819)) ([18caabf](https://github.com/shftwst/faff/commit/18caabfe9e9a9ba88cd69df443978ff1a49d8121))
* **FAFF-963:** declared-manifest matrix for the gateway prefix-planner ([#816](https://github.com/shftwst/faff/issues/816)) ([18d4956](https://github.com/shftwst/faff/commit/18d49568ea2c5824dc2bdc8dd25bace19206badf))
* **FAFF-964:** TTL-aware cache-write pricing (split cache_write into 5m/1h) ([#818](https://github.com/shftwst/faff/issues/818)) ([8dc79f8](https://github.com/shftwst/faff/commit/8dc79f8866454bcd17c4fafc47ba6bef9eb890bb))
* **FAFF-970:** lean the gateway kernel (28.6k to 23.4k, -4.4k on wtf/map) ([#821](https://github.com/shftwst/faff/issues/821)) ([079c385](https://github.com/shftwst/faff/commit/079c38506c25cff60867d459ef049ae202740d1c))

## [0.26.0](https://github.com/shftwst/faff/compare/faff--v0.25.0...faff--v0.26.0) (2026-09-01)


### Features

* **FAFF-607:** Lean the gateway prose (FAFF-487): -2,260 tokens, behaviour-preserving ([#814](https://github.com/shftwst/faff/issues/814)) ([958bc26](https://github.com/shftwst/faff/commit/958bc265447094e98af2a8ce6a44edabf1a93855))

## [0.25.0](https://github.com/shftwst/faff/compare/faff--v0.24.0...faff--v0.25.0) (2026-09-01)


### Features

* **FAFF-929:** reconcile decisions-register intents against the finalised spec ([#808](https://github.com/shftwst/faff/issues/808)) ([79f214f](https://github.com/shftwst/faff/commit/79f214f04fd65d3ac6e7d6bbf3768e2508a52288))
* **FAFF-961:** verification_tier tagging — delegate integration-tier DoD criteria off the code-blind holdout ([#811](https://github.com/shftwst/faff/issues/811)) ([47c1140](https://github.com/shftwst/faff/commit/47c114060f0f139ac689f50aa24a6d3d25e8902a))


### Bug Fixes

* **FAFF-926:** guarantee a non-empty top-level text on every Slack-bound andon payload ([#812](https://github.com/shftwst/faff/issues/812)) ([6820250](https://github.com/shftwst/faff/commit/68202503b96af2b8a9b7172a3bd80218932dc98e))
* **FAFF-948:** certify a reused worktree's base before graft trusts it ([#806](https://github.com/shftwst/faff/issues/806)) ([2a28bbc](https://github.com/shftwst/faff/commit/2a28bbc195136007392292d32e5263cf32b7e199))
* **FAFF-957:** worktree-aware review target + ambient-cwd/branch mismatch guard ([#809](https://github.com/shftwst/faff/issues/809)) ([04ae4f4](https://github.com/shftwst/faff/commit/04ae4f42f1ce2af0cc27a516ec24c367fd795b82))
* **FAFF-958:** refuse to anchor a drifted run-ledger fold in faff events anchor ([#810](https://github.com/shftwst/faff/issues/810)) ([fdb8419](https://github.com/shftwst/faff/commit/fdb8419e83ccf21bb0832c7500685519a6976a39))

## [0.24.0](https://github.com/shftwst/faff/compare/faff--v0.23.0...faff--v0.24.0) (2026-09-01)


### Features

* **FAFF-960:** anchor-sourced --include-anchors decision-capture export ([#804](https://github.com/shftwst/faff/issues/804)) ([1c84bd1](https://github.com/shftwst/faff/commit/1c84bd15db1a5fabf169c6d424150cd6606f847b))

## [0.23.0](https://github.com/shftwst/faff/compare/faff--v0.22.0...faff--v0.23.0) (2026-08-31)


### Features

* **FAFF-826:** read-only coordination-fidelity shadow study ([#795](https://github.com/shftwst/faff/issues/795)) ([b3d3225](https://github.com/shftwst/faff/commit/b3d3225ec6bd960acf0f688af92d6b9e6440cc7b))
* **FAFF-930:** blinded two-sided case-file spec-review adjudicator ([#797](https://github.com/shftwst/faff/issues/797)) ([407be00](https://github.com/shftwst/faff/commit/407be00b623492a6d45b2d1bc14d17f2cd94767f))
* **FAFF-950:** resumable review-pending hold when a slow spec-review fan-out would exceed the prep turn ([#802](https://github.com/shftwst/faff/issues/802)) ([0297df8](https://github.com/shftwst/faff/commit/0297df8e0a8aeda42f3fe1dea70d73fe84d6f666))
* **FAFF-952:** make the L4 wall-clock ceiling operator-disableable while live ([#800](https://github.com/shftwst/faff/issues/800)) ([6185e2c](https://github.com/shftwst/faff/commit/6185e2cd6c616c3b9ad7110139e16c4a2e50323b))
* **FAFF-953:** persist per-PRDR DoD verdict so cold coverage reproduces it ([#801](https://github.com/shftwst/faff/issues/801)) ([a2d12af](https://github.com/shftwst/faff/commit/a2d12af7e5e789bd5c3be4b10177f07fbf0879f8))
* **FAFF-954:** wire live decision-capture into the core-loop gates ([#799](https://github.com/shftwst/faff/issues/799)) ([8dd8d00](https://github.com/shftwst/faff/commit/8dd8d00bd39a2784170392293f0aa099787d0551))


### Bug Fixes

* **FAFF-951:** gate spec-review approve on a recorded review round ([#798](https://github.com/shftwst/faff/issues/798)) ([f793aa6](https://github.com/shftwst/faff/commit/f793aa61a0157645dff97f685b16976a8dc6a88d))

## [0.22.0](https://github.com/shftwst/faff/compare/faff--v0.21.0...faff--v0.22.0) (2026-08-31)


### Features

* **FAFF-907:** ratified-scope deferral in the spec-review design lenses ([#776](https://github.com/shftwst/faff/issues/776)) ([4b74fcd](https://github.com/shftwst/faff/commit/4b74fcd55cda9fa48386f09762db633a8eec5087))
* **FAFF-910:** record human-ratified spec-level tradeoffs the spec-review gate honours ([#779](https://github.com/shftwst/faff/issues/779)) ([9816007](https://github.com/shftwst/faff/commit/9816007a337f28a2a34159d5b37122196d9566f4))
* **FAFF-915:** trim adversarial-review context to diff-relevant regions ([#793](https://github.com/shftwst/faff/issues/793)) ([aef1d53](https://github.com/shftwst/faff/commit/aef1d5370424b77fc9cbdb790c8036a46457ccef))
* **FAFF-922:** spec-review judge scaffold — weigh standing objections, rule accept/park/keep-going ([#780](https://github.com/shftwst/faff/issues/780)) ([13fb323](https://github.com/shftwst/faff/commit/13fb3239f042970cfa83aeb80681217949746f46))
* **FAFF-932:** tokenomics eval suite for prompt/skill caching strategies ([#782](https://github.com/shftwst/faff/issues/782)) ([174f62b](https://github.com/shftwst/faff/commit/174f62b75a889a263835d9cb2fae87d2abc39742))
* **FAFF-935:** refuter objections carry {claim, evidence, predicted_consequence} ([#784](https://github.com/shftwst/faff/issues/784)) ([6be36d8](https://github.com/shftwst/faff/commit/6be36d873caa93dc765afb98260a8fcf6658dc91))
* **FAFF-936:** ground spec-review refuters in PRD goals ([#783](https://github.com/shftwst/faff/issues/783)) ([482c328](https://github.com/shftwst/faff/commit/482c328c96d5ee7b93d0de4b64afcd391526ad5c))
* **FAFF-943:** refuter objections carry spec_anchor for the judge's Argument-B binding ([#790](https://github.com/shftwst/faff/issues/790)) ([93a8865](https://github.com/shftwst/faff/commit/93a88659da939f234b5744248cdabba865db808a))
* **FAFF-945:** move spec-review infosec accept-bar to post-adjudication ([#792](https://github.com/shftwst/faff/issues/792)) ([080971d](https://github.com/shftwst/faff/commit/080971dc8ce9e8fabd89df556bd09fa5851961a6))
* **FAFF-947:** widen decision-capture instrumentation to the remaining decision-kernel predicates ([#794](https://github.com/shftwst/faff/issues/794)) ([f490f46](https://github.com/shftwst/faff/commit/f490f46d161bd85013ec9ce957ef225629266cf4))


### Bug Fixes

* apply qwen first-byte timeout per-backend, not at the ignored adversarial level ([#777](https://github.com/shftwst/faff/issues/777)) ([4525abb](https://github.com/shftwst/faff/commit/4525abb164e8cfc15841e9680febf7b7832f347e))
* **FAFF-940:** contract-output mode on review-call so the spec-review judge can dispatch ([#785](https://github.com/shftwst/faff/issues/785)) ([86bcba4](https://github.com/shftwst/faff/commit/86bcba4aa5f759310e517e431b1b97fe161be789))
* **FAFF-941:** reliable unattended spec-review judge dispatch ([#787](https://github.com/shftwst/faff/issues/787)) ([1200b24](https://github.com/shftwst/faff/commit/1200b24b0f4728baf614b89c84851626e23305a0))
* **FAFF-942:** spec-review lens no-op resilience + 429 no-retry ([#788](https://github.com/shftwst/faff/issues/788)) ([59fb175](https://github.com/shftwst/faff/commit/59fb175e4263b7811d8bef3c2a80751cb5ba0a64))

## [0.21.0](https://github.com/shftwst/faff/compare/faff--v0.20.0...faff--v0.21.0) (2026-08-28)


### Features

* add new adversarial backend ([#751](https://github.com/shftwst/faff/issues/751)) ([ecf673f](https://github.com/shftwst/faff/commit/ecf673f1ff76855cf0df779ab8e2df43e0c7621e))
* **FAFF-842:** L3 cross-firing resume of a stranded In Review PR (recovery-claim + disposition) ([#761](https://github.com/shftwst/faff/issues/761)) ([c921761](https://github.com/shftwst/faff/commit/c9217617607df82a726b14c9b70e15782fb2e6d0))
* **FAFF-849:** gate ladder executes the wider recognised set (639b) ([#762](https://github.com/shftwst/faff/issues/762)) ([4899a86](https://github.com/shftwst/faff/commit/4899a865e7fe297dcd86d7dd2a7a0c112f552b70))
* **FAFF-872:** fold the native ollama adversarial transport onto the OpenAI-compatible /v1 path ([#764](https://github.com/shftwst/faff/issues/764)) ([185bf20](https://github.com/shftwst/faff/commit/185bf207d64097629aef1b263c12155063430a91))
* **FAFF-888:** spec-review backend reputation ledger strikes a candidate-degenerate reviewer at slot selection ([#770](https://github.com/shftwst/faff/issues/770)) ([431e25e](https://github.com/shftwst/faff/commit/431e25e8ce40896da991c63741fa5205975316ad))
* **FAFF-894:** wire the dispatched-lane custody producer ([#765](https://github.com/shftwst/faff/issues/765)) ([1aa8bb6](https://github.com/shftwst/faff/commit/1aa8bb6e3a867e924cc3b21adf18b8fdd44d468e))
* **FAFF-895:** broaden the interactive custody stamp to the --pr L4 merge path ([#767](https://github.com/shftwst/faff/issues/767)) ([b8f5142](https://github.com/shftwst/faff/commit/b8f5142b4577e4ed38aa6db708ac0ae973853fe1))
* **FAFF-896:** release a dead headless-resume claim on the turn it dies ([#763](https://github.com/shftwst/faff/issues/763)) ([e99802c](https://github.com/shftwst/faff/commit/e99802c3e9c37106d9b14b3e2525f0e8e2a9b6a3))
* **FAFF-900:** graceful spec-review outage handling — in-turn retry + resumable outage-hold ([#771](https://github.com/shftwst/faff/issues/771)) ([cbd83dd](https://github.com/shftwst/faff/commit/cbd83dda7b5595ca01e9a9143a3cd555ba89f91d))
* **FAFF-906:** clock-skew-safe staleness + atomic reclaim in the shared claim-store primitive ([#754](https://github.com/shftwst/faff/issues/754)) ([f0c137d](https://github.com/shftwst/faff/commit/f0c137de6e138f39bb2b0d0cdab7a079c2db5f8f))
* **FAFF-909:** persist the spec-review convergence window across restart or human unpark ([#768](https://github.com/shftwst/faff/issues/768)) ([d94fba7](https://github.com/shftwst/faff/commit/d94fba7887e88fbf19ba3ca7f8668f5b21e0cf8a))
* **FAFF-911:** operator-configurable adversarial-review output cap (adversarial.num_predict) ([#755](https://github.com/shftwst/faff/issues/755)) ([d972e54](https://github.com/shftwst/faff/commit/d972e5464eef8d9926cd9ddd57022654fa3ba233))
* **FAFF-912:** narrow, audited --accept-review-unavailable merge disposition ([#775](https://github.com/shftwst/faff/issues/775)) ([9042402](https://github.com/shftwst/faff/commit/90424023829e85ee85a50549b58d0706698f7ef0))
* **FAFF-914:** per-model reasoning-control passthrough for adversarial backends ([#757](https://github.com/shftwst/faff/issues/757)) ([5bb6758](https://github.com/shftwst/faff/commit/5bb6758e24a0071209ff84a0adbd43d3e032ee57))
* **FAFF-917:** rename adversarial output-cap config key num_predict → max_tokens ([#758](https://github.com/shftwst/faff/issues/758)) ([f7eea3b](https://github.com/shftwst/faff/commit/f7eea3baad35cf526992390e0516fa10044e133a))
* **FAFF-918:** thinking_token_budget reasoning-cap fixes the review empty-content bug ([#760](https://github.com/shftwst/faff/issues/760)) ([31f8821](https://github.com/shftwst/faff/commit/31f882174551d403da581eaf3a3e5b33be490cac))
* **FAFF-919:** faff ratified-scope, assemble + validate the ratified-scope block ([#766](https://github.com/shftwst/faff/issues/766)) ([dd58893](https://github.com/shftwst/faff/commit/dd58893a882e879c714c92dcc65e708e9e90148a))


### Bug Fixes

* **FAFF-899:** gate L4 guardrail preflight on structural presence, not each subcommand's --selftest suite ([#769](https://github.com/shftwst/faff/issues/769)) ([ccedf0a](https://github.com/shftwst/faff/commit/ccedf0af872653b120d2e7ac1c0cfc2490f110ea))
* **FAFF-905:** relax review-bench shape() clean-pass detection to accept header-wrapped clean refutations ([#774](https://github.com/shftwst/faff/issues/774)) ([670c92a](https://github.com/shftwst/faff/commit/670c92a6b486f241c8440b749c532f4d787f2fe3))
* sign off release-please commits so the dco check passes ([#772](https://github.com/shftwst/faff/issues/772)) ([a94dfb1](https://github.com/shftwst/faff/commit/a94dfb1bc7ff2227e8782b7e08943500a4c2fb0e))

## [0.20.0](https://github.com/shftwst/faff/compare/faff--v0.19.0...faff--v0.20.0) (2026-08-24)


### Features

* **FAFF-474:** live-lane LIVE_KINDS holdout adapter (host-mediated agentic drive) ([#746](https://github.com/shftwst/faff/issues/746)) ([32a3872](https://github.com/shftwst/faff/commit/32a38722985c84af7be09f74355ae523055ce428))
* **FAFF-852:** evaluator per-request auth plumbing for token/preview transport occupants ([#736](https://github.com/shftwst/faff/issues/736)) ([4d839bc](https://github.com/shftwst/faff/commit/4d839bcb2aa7f95706179e2a3f75abda35414e36))
* **faff-853:** mechanize obligation-5 Class-A re-baseline as a faff integrity-digest rebaseline verb ([#735](https://github.com/shftwst/faff/issues/735)) ([369a062](https://github.com/shftwst/faff/commit/369a062c06a73e4e7e2fced9d5dd4ad9fe1bb0c4))
* **FAFF-854:** state-based turn-survival Stop hook (turncheck) + disposition backstop ([#744](https://github.com/shftwst/faff/issues/744)) ([27c2b90](https://github.com/shftwst/faff/commit/27c2b90f5e49c95d2c6c9c55df73e75d71732d8a))
* **FAFF-877:** shared bounded-operation supervisor for long producer and engine dispatches ([#745](https://github.com/shftwst/faff/issues/745)) ([55b834e](https://github.com/shftwst/faff/commit/55b834ea044480d0bfb39a5a45476cbc740de71c))
* **FAFF-889:** reuse the recovery-claim primitive as the build-queue mutex; demote faff-claimed to a breadcrumb ([#743](https://github.com/shftwst/faff/issues/743)) ([fce0da3](https://github.com/shftwst/faff/commit/fce0da39a3111a6143c6d292b873602bb9c86112))
* **FAFF-891:** collision-resistant machine-id resolver + negative-test harness ([#740](https://github.com/shftwst/faff/issues/740)) ([fa05705](https://github.com/shftwst/faff/commit/fa05705c5fd638517de93847daedce4912a8f906))
* **FAFF-893:** interactive custody stamp — per-issue merge-floor custody verdict on the --local L4 path ([#738](https://github.com/shftwst/faff/issues/738)) ([24d3d55](https://github.com/shftwst/faff/commit/24d3d55405345b2e235b3bb12ed906a5dfde9f59))
* **FAFF-903:** reorder the review fan-out payload to a shared cacheable prefix ([#748](https://github.com/shftwst/faff/issues/748)) ([64d4184](https://github.com/shftwst/faff/commit/64d41846e68a6cb4b7aa2db3ef7f7dffdec15005))
* **FAFF-904:** adopt review-bench as the in-repo review benchmark harness ([#747](https://github.com/shftwst/faff/issues/747)) ([f577884](https://github.com/shftwst/faff/commit/f5778841d9d7a0a55afac2444820ba75519e0a65))


### Bug Fixes

* **FAFF-892:** merge floor admits the digest-verified custody basis (custody-trusted) ([#739](https://github.com/shftwst/faff/issues/739)) ([9397996](https://github.com/shftwst/faff/commit/93979966259ddd45e1d40fbca233020befa0f98d))
* **FAFF-897:** carry first_byte_timeout through the refs: backend-config form ([#742](https://github.com/shftwst/faff/issues/742)) ([47d8131](https://github.com/shftwst/faff/commit/47d81312125a61fbff8defb44aea4f9cba3108cb))
* **FAFF-898:** send enable_thinking for reasoning_off on OpenAI-compatible transports ([#741](https://github.com/shftwst/faff/issues/741)) ([954b3bb](https://github.com/shftwst/faff/commit/954b3bb318471560090925812f52af9aca42fd7d))

## [0.19.0](https://github.com/shftwst/faff/compare/faff--v0.18.0...faff--v0.19.0) (2026-08-20)


### Features

* **FAFF-734:** publish the Fly.io L3 FAFF-472 run as a v0.1-conformant external-verification case ([#717](https://github.com/shftwst/faff/issues/717)) ([c1b51d4](https://github.com/shftwst/faff/commit/c1b51d4d645812e97301bd2996f740eb93ef9d37))
* **FAFF-743:** publish the external-verification protocol v0.1 ([#715](https://github.com/shftwst/faff/issues/715)) ([c41ab44](https://github.com/shftwst/faff/commit/c41ab44a31a0c79c7a24c792e76af88065367493))
* **FAFF-777:** gate scope-drift's outward-boundary-reach to a non-parking rung ([#706](https://github.com/shftwst/faff/issues/706)) ([1550515](https://github.com/shftwst/faff/commit/15505158a8a1828556d585a78c168d260ae64afd))
* **FAFF-817:** a first-class transport slot for evaluator-SUT reachability ([#705](https://github.com/shftwst/faff/issues/705)) ([3200432](https://github.com/shftwst/faff/commit/32004329e3e63ea21ae21b937ff0d16874a601f5))
* **FAFF-820:** faff bundle-recover — read-only later-executor recovery from a verified Phase 0 bundle ([#701](https://github.com/shftwst/faff/issues/701)) ([d7e9b49](https://github.com/shftwst/faff/commit/d7e9b494ce5b5f9c90c8a2b7d341b64a1e00404d))
* **FAFF-821:** capture decision-kernel inputs and chosen actions for Phase 1 fidelity ([#723](https://github.com/shftwst/faff/issues/723)) ([0111c83](https://github.com/shftwst/faff/commit/0111c83b51c2ae6a2d1c281fe1e068c50f3abc6c))
* **FAFF-843:** foldCorrectiveAuthority — digest-custody basis grants corrective Channel A ([#708](https://github.com/shftwst/faff/issues/708)) ([03bbbe6](https://github.com/shftwst/faff/commit/03bbbe62b80e1ff7c08e37e0c22fa3af69ce0c14))
* **FAFF-844:** staged fix cycle for landing conflicts/regressions ([#729](https://github.com/shftwst/faff/issues/729)) ([7fb1386](https://github.com/shftwst/faff/commit/7fb13867f0d77b847e950e7dd226b747358ffd4e))
* **FAFF-845:** enrich Phase 0 recovery bundle — contract_fingerprint + landing-progress ([#704](https://github.com/shftwst/faff/issues/704)) ([4b0ee3c](https://github.com/shftwst/faff/commit/4b0ee3cb003a56f0e94a46050c8b605407c85051))
* **FAFF-847:** heartbeat-freshness-vs-logged-progress correlation signal (close the vector-4b residual) ([#702](https://github.com/shftwst/faff/issues/702)) ([c6158cf](https://github.com/shftwst/faff/commit/c6158cf346b8c7624160e2c89a4666daa8ce97ad))
* **FAFF-848:** recognise the invariant lints, two-tier dedup, and partial + coverage in gate discovery ([#728](https://github.com/shftwst/faff/issues/728)) ([098ce28](https://github.com/shftwst/faff/commit/098ce284668533637f8acbcfbbc805fff5194a32))
* **FAFF-859:** lane-isolation declared field — two-axis vocabulary + config-declares→emit→assert-in ([#709](https://github.com/shftwst/faff/issues/709)) ([4302fd5](https://github.com/shftwst/faff/commit/4302fd585a2406474447f7b3829c05b9a2326231))
* **FAFF-860:** landing-command comment for build-complete PRs ([#699](https://github.com/shftwst/faff/issues/699)) ([4e3d455](https://github.com/shftwst/faff/commit/4e3d4553469a77bb967fbd2994c2661df2b48083))
* **FAFF-863:** add write-once recovery-claim ref gating the lights-out --resume continuation boundary ([#725](https://github.com/shftwst/faff/issues/725)) ([4353c95](https://github.com/shftwst/faff/commit/4353c95d5f6c8e2461b57674ffc0549f7f5eed7c))
* **FAFF-870:** per-consumer adversarial-review backend chains ([#716](https://github.com/shftwst/faff/issues/716)) ([06813fa](https://github.com/shftwst/faff/commit/06813faab4b8d7aa562e9d8680fe05d3d58cf926))
* **FAFF-873:** add configurable reasoning_effort to the OpenAI-compatible adversarial payload ([#724](https://github.com/shftwst/faff/issues/724)) ([60532b1](https://github.com/shftwst/faff/commit/60532b11d025d0d086987d1cde534954547fdd5f))
* **FAFF-874:** spec-review loop cap yields to a convergence signal ([#718](https://github.com/shftwst/faff/issues/718)) ([a8fc36c](https://github.com/shftwst/faff/commit/a8fc36c9bb8f0e16c6a19b29e78a9e1c4cf881a1))
* **FAFF-875:** add faff prdr land --local for git-only doc-only PRDR landing ([#721](https://github.com/shftwst/faff/issues/721)) ([ea6d446](https://github.com/shftwst/faff/commit/ea6d4464800978f44d5f45d7215021095a114362))
* **FAFF-885:** first-byte deadline so a buffering backend fails over as fast as an unreachable one ([#727](https://github.com/shftwst/faff/issues/727)) ([136f49d](https://github.com/shftwst/faff/commit/136f49d7f3ad15727b20f890da24840ba68ac369))
* **FAFF-886:** pin the spec-review reviewer across a spec's loop (prefer-with-fallback) ([#733](https://github.com/shftwst/faff/issues/733)) ([774c0c6](https://github.com/shftwst/faff/commit/774c0c682468d06fe8d256e8d8dc7cde64deb176))
* **FAFF-887:** make the poller's FAFF_RUN_HEARTBEAT_STALE_SECS no-op loud ([#730](https://github.com/shftwst/faff/issues/730)) ([092be75](https://github.com/shftwst/faff/commit/092be756712d2b91cdf0c90db32d62b2fba0f798))


### Bug Fixes

* **FAFF-682:** reword unowned-sibling-mutation to drop accusatory framing ([#710](https://github.com/shftwst/faff/issues/710)) ([7e8dc51](https://github.com/shftwst/faff/commit/7e8dc51ea639cc27567b0c2c8b75c0781fb45696))
* **FAFF-794:** add known-key (schema) lint to faff config check ([#707](https://github.com/shftwst/faff/issues/707)) ([bbe0ebf](https://github.com/shftwst/faff/commit/bbe0ebf506a59e52455b936eabb7c55289bcde1c))
* **FAFF-856:** store PRD-goals citation as a JSON array, not a bare comma-join ([#712](https://github.com/shftwst/faff/issues/712)) ([cedf0b0](https://github.com/shftwst/faff/commit/cedf0b0146b3ef9ff5d542d072e83d45ab9cc11d))
* **FAFF-857:** sanctioned review-call.mjs helper leads the adversarial-transport call site ([#711](https://github.com/shftwst/faff/issues/711)) ([1ae47d2](https://github.com/shftwst/faff/commit/1ae47d2c47b5392c6e1eded04820fc78159466ed))
* **FAFF-858:** reuse the inherited FAFF_RUN_DIR as the L4 build ledger end to end ([#720](https://github.com/shftwst/faff/issues/720)) ([24a91c2](https://github.com/shftwst/faff/commit/24a91c2af2189f56b9f7d9b370c0d56eb22a5b1a))
* **FAFF-864:** share one effects ledger between the landing declare and merge-gate ([#703](https://github.com/shftwst/faff/issues/703)) ([075c85e](https://github.com/shftwst/faff/commit/075c85eb25a79577b5b2ab597d13f18b62d88a60))
* **FAFF-865:** guard bundle.js verify anchor-file materialisation against path escape ([#714](https://github.com/shftwst/faff/issues/714)) ([d3a5cdd](https://github.com/shftwst/faff/commit/d3a5cdd494e0fcc61ef2e94ea9cc2ff56d03f6eb))
* **FAFF-869:** transport dind-in-cage arm selects shared network under rootless ([#719](https://github.com/shftwst/faff/issues/719)) ([bf85fc9](https://github.com/shftwst/faff/commit/bf85fc9882b31a13d1fdf06bb07cba59aa81c7c6))
* **FAFF-876:** resolve the run-close boundary at the run-anchor root ([#722](https://github.com/shftwst/faff/issues/722)) ([dc45ea4](https://github.com/shftwst/faff/commit/dc45ea40b496569ad21fce3c427e7015608cdb2b))
* **FAFF-882:** drop the faff gateway from review-call --context ([#732](https://github.com/shftwst/faff/issues/732)) ([96a5060](https://github.com/shftwst/faff/commit/96a50602726936e25928faf666213cdb9ce9beb5))
* **FAFF-884:** inflightcheck Stop hook — refuse a turn-end with an Agent dispatch still in flight ([#731](https://github.com/shftwst/faff/issues/731)) ([08be668](https://github.com/shftwst/faff/commit/08be668c14dad30c8a808a8bdb776754d4bceeff))

## [0.18.0](https://github.com/shftwst/faff/compare/faff--v0.17.0...faff--v0.18.0) (2026-08-17)


### Features

* **FAFF-107:** sensitive-data redaction at durable-write boundaries ([#682](https://github.com/shftwst/faff/issues/682)) ([0c2613b](https://github.com/shftwst/faff/commit/0c2613bc04563e60144fa7c76ec7dc6bc6f387e2))
* **FAFF-214:** prevent cited sibling issues from being claimed by PR automation ([#650](https://github.com/shftwst/faff/issues/650)) ([ce8ed32](https://github.com/shftwst/faff/commit/ce8ed32d9e7a2cee854bef716910f99ae88bc090))
* **FAFF-239:** sweep external refs from SKILL.md + enforce self-contained prose ([#646](https://github.com/shftwst/faff/issues/646)) ([8bb25e7](https://github.com/shftwst/faff/commit/8bb25e70f701387226639530db45b36d8afc2748))
* **FAFF-511:** add the annotate floor for sentry check's reconcile-only case ([#695](https://github.com/shftwst/faff/issues/695)) ([de71e9a](https://github.com/shftwst/faff/commit/de71e9a4b346f9fc34a3b7d24b26f1120e559a10))
* **FAFF-608:** add faff sentry check --summary-md FILE renderer flag + adopter CI note ([#684](https://github.com/shftwst/faff/issues/684)) ([e3f0f42](https://github.com/shftwst/faff/commit/e3f0f42673af606a250d155b58f767fe0e5b4e69))
* **FAFF-771:** lint-cli-coverage asserts the declared test exercises the command ([#647](https://github.com/shftwst/faff/issues/647)) ([caace77](https://github.com/shftwst/faff/commit/caace77f687c8103bf741b173170edcc5758b3a0))
* **FAFF-781:** configurable informational andon messages for run lifecycle events ([#652](https://github.com/shftwst/faff/issues/652)) ([f1189f3](https://github.com/shftwst/faff/commit/f1189f3ef92e1ab7ee5c7c2ede9bcb68f3c70d69))
* **FAFF-784:** require recorded custody at the dispatcher merge gate ([#662](https://github.com/shftwst/faff/issues/662)) ([741639e](https://github.com/shftwst/faff/commit/741639e8a2a075b6cf2cd5d40b48954fd07d2d7a))
* **FAFF-791:** location-independent endpoint surface in env compose-gen ([#675](https://github.com/shftwst/faff/issues/675)) ([3d413af](https://github.com/shftwst/faff/commit/3d413af3c0d6b7b453f6d1d9c48f91dbb6eb1534))
* **FAFF-793:** bounded, killable process-group spawner for adversarial review ([#651](https://github.com/shftwst/faff/issues/651)) ([cd7b6ba](https://github.com/shftwst/faff/commit/cd7b6bacb524cb88d92c7629c2f48495fdaa4382))
* **FAFF-796:** mint a git-only run-level tamper-evident anchor ([#663](https://github.com/shftwst/faff/issues/663)) ([13a558e](https://github.com/shftwst/faff/commit/13a558e33ca25ff7e85e50e93111db3ec11e43e1))
* **FAFF-797:** auto-close a merged-but-unclosed L3 run ledger (faff reconcile-recover) ([#683](https://github.com/shftwst/faff/issues/683)) ([5fda433](https://github.com/shftwst/faff/commit/5fda4334743df482f99b92ef82f0243e8a90e3d6))
* **FAFF-814:** eager, containment-gated discovered-scope jotting at L4 ([#671](https://github.com/shftwst/faff/issues/671)) ([2a1eaaa](https://github.com/shftwst/faff/commit/2a1eaaa476030826d3ce287c62e0b44e89b29eb2))
* **FAFF-819:** publish immutable Phase 0 recovery bundles with a fail-closed verifier ([#696](https://github.com/shftwst/faff/issues/696)) ([674aa0d](https://github.com/shftwst/faff/commit/674aa0dfa6f9673174ac594542193ee60db28d1a))
* **FAFF-841:** graft drives its PR to merged via a bounded landing loop (poll, rebase, re-run, merge) ([#693](https://github.com/shftwst/faff/issues/693)) ([dcee888](https://github.com/shftwst/faff/commit/dcee888d943392959438d36fd132de078ef1055a))
* **FAFF-846:** faff landing-progress — persisted fix-cycle counter ([#694](https://github.com/shftwst/faff/issues/694)) ([8e9065b](https://github.com/shftwst/faff/commit/8e9065b96e343df4d8bab6f6d2ade7e538a4ea4e))


### Bug Fixes

* **FAFF-465:** deterministic single-shot terminal disposition on adversarial-chain exhaustion ([#664](https://github.com/shftwst/faff/issues/664)) ([da984e2](https://github.com/shftwst/faff/commit/da984e2a39662d9565dac8bdbf74503ff5c8bf37))
* **FAFF-586:** correct README to the namespaced marketplace command spellings ([#686](https://github.com/shftwst/faff/issues/686)) ([f980f17](https://github.com/shftwst/faff/commit/f980f17dbad94de28b79da4cd8ac316be5c04311))
* **FAFF-744:** bound the SSH-transport network wait in graft's remote base resolver ([#660](https://github.com/shftwst/faff/issues/660)) ([d6a1a7c](https://github.com/shftwst/faff/commit/d6a1a7c8a66db9e83fd19a96ec796c5d30e517e2))
* **FAFF-757:** harden run-id minting against same-second collisions ([#661](https://github.com/shftwst/faff/issues/661)) ([4441d67](https://github.com/shftwst/faff/commit/4441d679ccfbc9b1117478006b743d521556c714))
* **FAFF-779:** park needs-decision-first on a failed resolve-attempt, instead of routing out ([#648](https://github.com/shftwst/faff/issues/648)) ([904face](https://github.com/shftwst/faff/commit/904facec6b0bd0949ef622aec40f34d8f5f48627))
* **FAFF-782:** detect merged-but-unclosed L3 drains + remove the 600s bg-wait ceiling ([#654](https://github.com/shftwst/faff/issues/654)) ([16e4ce4](https://github.com/shftwst/faff/commit/16e4ce468b7529cb4db71d63af4b2cbbfdfbcf96))
* **FAFF-785:** make node --test suite hermetic against ambient faff env ([#658](https://github.com/shftwst/faff/issues/658)) ([d944c58](https://github.com/shftwst/faff/commit/d944c588339b00d027e0069224fa8226011e7163))
* **FAFF-788:** stamp top-level level on the L3/beep-boop run-ledger at genesis ([#655](https://github.com/shftwst/faff/issues/655)) ([dab2ee9](https://github.com/shftwst/faff/commit/dab2ee9b63a23e73e2c08ea4aaf6b244ed925802))
* **FAFF-798:** gate sentrycheck andon page on actsOnSentryAbort ([#677](https://github.com/shftwst/faff/issues/677)) ([b493379](https://github.com/shftwst/faff/commit/b49337909ef6e91df04557b87d7d5f0943421c6b))
* **FAFF-806:** classify review-chain kind discriminator on raw returned bytes ([#668](https://github.com/shftwst/faff/issues/668)) ([0104d15](https://github.com/shftwst/faff/commit/0104d1500063235b2ebec71a4ae95248da052b08))
* **FAFF-808:** add a git-only pin to force git-only regardless of a discovered tracker MCP ([#670](https://github.com/shftwst/faff/issues/670)) ([0649bfc](https://github.com/shftwst/faff/commit/0649bfc3de3f2241d8c0cb554d338f0afa82b8d5))
* **FAFF-809:** converge instead of stopping after L4 section 0a planning ([#669](https://github.com/shftwst/faff/issues/669)) ([e63cd8a](https://github.com/shftwst/faff/commit/e63cd8af351f9e0f399eac629c0af943374b10ae))
* **FAFF-810:** autonomous /faff-plot re-entry on a mid-prep methodology reject-approach (L4) ([#674](https://github.com/shftwst/faff/issues/674)) ([33bcb07](https://github.com/shftwst/faff/commit/33bcb078dd25312897c437798fdcbac8569011ec))
* **FAFF-811:** split multi-lens reject-approach routing so design-lens objections survive a plot re-slice ([#672](https://github.com/shftwst/faff/issues/672)) ([7fae147](https://github.com/shftwst/faff/commit/7fae14724ef69d64613b2c14ff8467684c7807f9))
* **FAFF-812:** dod classify born-verifiability lint — flag DoD items with no observable oracle ([#673](https://github.com/shftwst/faff/issues/673)) ([5bea49b](https://github.com/shftwst/faff/commit/5bea49b075d047c83419d37e57eb27a86ca88dfb))
* **FAFF-813:** canonicalise entrypoint guards through realpathSync for symlinked installs ([#667](https://github.com/shftwst/faff/issues/667)) ([85ab7fa](https://github.com/shftwst/faff/commit/85ab7fac955a3e82cbec093e500f905535a7e649))
* **FAFF-815:** distinguish PRDR under-citation from over-scope in the YAGNI arbitration ([#676](https://github.com/shftwst/faff/issues/676)) ([034cbcb](https://github.com/shftwst/faff/commit/034cbcb4c9700a5e6b4e3912301165a561bab019))
* **FAFF-816:** wire yagni-judge Phase-2 to a fit adversarial transport ([#678](https://github.com/shftwst/faff/issues/678)) ([b5a7eb5](https://github.com/shftwst/faff/commit/b5a7eb5afa7b2ff2d0d14c8784ecb4bba89487b2))
* **FAFF-818:** harden env base.host validation to a positive hostname/IP allowlist ([#679](https://github.com/shftwst/faff/issues/679)) ([ecd10cc](https://github.com/shftwst/faff/commit/ecd10ccef94182951ae3f31b4fe309f4362f2f8e))
* **FAFF-835:** narrow tidy stale-park case-1 so a mid-build park is not stripped ([#691](https://github.com/shftwst/faff/issues/691)) ([7911982](https://github.com/shftwst/faff/commit/79119825972873ec6fe13736bc9feead19a780da))
* **FAFF-836:** expose env base.host to the CLI (--base-host + config fallback) ([#681](https://github.com/shftwst/faff/issues/681)) ([29dd8bf](https://github.com/shftwst/faff/commit/29dd8bf156c1db8cf7f8292d46488209f4da426c))
* **FAFF-840:** accept contract-fenced infra-profile input at all profile-read sites ([#689](https://github.com/shftwst/faff/issues/689)) ([f4d3bab](https://github.com/shftwst/faff/commit/f4d3bab1c63f90744c7bfd3f1ae65c27f881f320))
* **FAFF-850:** bound the metadata field-reader so a blank field reads blank ([#697](https://github.com/shftwst/faff/issues/697)) ([be6ce22](https://github.com/shftwst/faff/commit/be6ce2278ce54009542a7cc9056f0cfa7f08c79f))

## [0.17.0](https://github.com/shftwst/faff/compare/faff--v0.16.0...faff--v0.17.0) (2026-08-12)


### Features

* **FAFF-417:** deterministic prep-time build-tier CLI + models/effort by-tier routing ([#641](https://github.com/shftwst/faff/issues/641)) ([efb87ea](https://github.com/shftwst/faff/commit/efb87ea71ad2453b837cda625c6c8270b3ed3d6d))
* **FAFF-472:** page andon in real time on a sentry trip ([#643](https://github.com/shftwst/faff/issues/643)) ([cd062ac](https://github.com/shftwst/faff/commit/cd062ac5be5387ba073553dfccd868b3dda7554c))

## [0.16.0](https://github.com/shftwst/faff/compare/faff--v0.15.0...faff--v0.16.0) (2026-08-11)


### Features

* **FAFF-386:** andon light — push alerting/escalation channel for run-critical events ([#619](https://github.com/shftwst/faff/issues/619)) ([5d2f27b](https://github.com/shftwst/faff/commit/5d2f27b8e733bb9c261113846d119598d314a29d))
* **FAFF-483:** harness-abstraction seam register + faff harness lint ([#626](https://github.com/shftwst/faff/issues/626)) ([719233d](https://github.com/shftwst/faff/commit/719233dc1b34e10e58908a47b7e1d019bbaafd6f))
* **FAFF-500:** faff economics --by phase — explore/synthesis/build token & turn split ([#618](https://github.com/shftwst/faff/issues/618)) ([d4990ad](https://github.com/shftwst/faff/commit/d4990ad3d8deefa1c230dd4c8f980068d9a39f03))
* **FAFF-581:** registry-derived CLI selftest battery, coverage gate, worktree-prune in CI, publish-only coverage ([#605](https://github.com/shftwst/faff/issues/605)) ([db62cb4](https://github.com/shftwst/faff/commit/db62cb41be2de6d6ff938084678c0c217e0c5286))
* **FAFF-699:** bake the loop next-step and recovery offers into skill prose ([#607](https://github.com/shftwst/faff/issues/607)) ([b211332](https://github.com/shftwst/faff/commit/b2113327de06cc63bc657d76ed76e9a4e112f1d3))
* **FAFF-703:** stamp harness+model provenance across durable artifacts ([#638](https://github.com/shftwst/faff/issues/638)) ([4d78cb3](https://github.com/shftwst/faff/commit/4d78cb37f11884d81109fd0b3e4752b5fe8b1eb7))
* **FAFF-761:** mint an honest L2 run-ledger + events chain for standalone interactive graft ([#640](https://github.com/shftwst/faff/issues/640)) ([ab724ce](https://github.com/shftwst/faff/commit/ab724ce88c3a5b4cb3b9bb92c0118dce68018705))
* **FAFF-766:** Sentry pause-acting for unattended L3 ([#639](https://github.com/shftwst/faff/issues/639)) ([ed0d2f1](https://github.com/shftwst/faff/commit/ed0d2f1b9821d7e4fc58ca3c55db1de3bdf2f01d))


### Bug Fixes

* **FAFF-430:** constrain tracking.git_host to github at config-validation time ([#623](https://github.com/shftwst/faff/issues/623)) ([897493c](https://github.com/shftwst/faff/commit/897493c94a9aa033b2469a8b77e14d154deec2ac))
* **FAFF-584:** make the prompt-lint prose-tier gates real ([#617](https://github.com/shftwst/faff/issues/617)) ([092dbce](https://github.com/shftwst/faff/commit/092dbce46b03ef4caa34ae881cfa76048b46a1b5))
* **FAFF-640:** fold engine spend into economics --by class and --by day ([#637](https://github.com/shftwst/faff/issues/637)) ([1309736](https://github.com/shftwst/faff/commit/13097365dccf0f9c5c51379f900abd630a5dd004))
* **FAFF-642:** announce and attribute the engine-call latest-run spend fallback ([#636](https://github.com/shftwst/faff/issues/636)) ([9eed3d1](https://github.com/shftwst/faff/commit/9eed3d1759dd84e59017c2523aa5d607300a39d2))
* **FAFF-762:** re-target validate-macos at the impure git/path/bash surface ([#622](https://github.com/shftwst/faff/issues/622)) ([da34b41](https://github.com/shftwst/faff/commit/da34b4127f8c40dd2ca507851a59b535988bdc60))
* **FAFF-764:** give scope-drift a real behaviour-derived detector ([#625](https://github.com/shftwst/faff/issues/625)) ([cc96339](https://github.com/shftwst/faff/commit/cc96339433b21b13696567ac70e8eb72d1aa375c))
* **FAFF-765:** de-level the Sentry abort kill-switch onto declared attendedness ([#621](https://github.com/shftwst/faff/issues/621)) ([2f2437f](https://github.com/shftwst/faff/commit/2f2437f50a78b4303e29c965983e4dc0d1b1e914))
* **FAFF-772:** correct eval selftest argv, guard it with a test ([#634](https://github.com/shftwst/faff/issues/634)) ([c36d084](https://github.com/shftwst/faff/commit/c36d0848e08aca29adca7d21bd248c7e6b7f34a0))
* **FAFF-775:** retry recursive teardown rm to end flaky ENOTEMPTY in link-skills-worktree ([#630](https://github.com/shftwst/faff/issues/630)) ([229c427](https://github.com/shftwst/faff/commit/229c427609985bbdb3b5a557383f11c282e454e2))
* **FAFF-780:** apply faff-parked alongside faff-repeat-parked on tidy's repeat-park demotion ([#633](https://github.com/shftwst/faff/issues/633)) ([6161fa7](https://github.com/shftwst/faff/commit/6161fa71f3875422c7fc73aef9962fcbac7b3ce0))

## [0.15.0](https://github.com/shftwst/faff/compare/faff--v0.14.0...faff--v0.15.0) (2026-08-11)


### Features

* **FAFF-448:** decisions register (ADR-lite) + faff decisions CLI ([#615](https://github.com/shftwst/faff/issues/615)) ([f7ce474](https://github.com/shftwst/faff/commit/f7ce4744137ec5c6bac21d9126b69c975bc06874))
* **FAFF-621:** chain declared-effects.jsonl with the same per-line prev-hash mechanism as events.jsonl ([#603](https://github.com/shftwst/faff/issues/603)) ([9a63acd](https://github.com/shftwst/faff/commit/9a63acd819e7f5178ff0f05b0dcd493db337850c))
* **FAFF-751:** extend the integrity-digest bracket to per-issue evidence + merge-tail members ([#602](https://github.com/shftwst/faff/issues/602)) ([6f98259](https://github.com/shftwst/faff/commit/6f98259fddf2b16bf206ae3b6c3e90474bfce89e))
* **FAFF-754:** Implement the cleaner repository documentation structure ([#598](https://github.com/shftwst/faff/issues/598)) ([84571b6](https://github.com/shftwst/faff/commit/84571b63b3b8df944bc6761935575918d5a39835))


### Bug Fixes

* **FAFF-561:** isolate worktree-root test from ambient git-context env ([#610](https://github.com/shftwst/faff/issues/610)) ([610f734](https://github.com/shftwst/faff/commit/610f73496a1c4c001542c7421849eba296dd3f65))
* **FAFF-641:** economics --by model spend-source label reaches the rendered table ([#614](https://github.com/shftwst/faff/issues/614)) ([6494651](https://github.com/shftwst/faff/commit/649465134c7d99b4a80244d259b0dc934410aff0))
* **FAFF-723:** faff doctor usage string --target placeholder to DIR ([#606](https://github.com/shftwst/faff/issues/606)) ([78bf946](https://github.com/shftwst/faff/commit/78bf946074f504f088e0ba4a96a8fcacbf8f5bd7))
* **FAFF-767:** detect budget-metering-degraded at L3 + run-scoped surface intervention ([#616](https://github.com/shftwst/faff/issues/616)) ([93e7a15](https://github.com/shftwst/faff/commit/93e7a15d39f619a3403bd301884893912043a178))
* **FAFF-774:** heartbeat-bracket the graft CI-wait so it can't false-abort ([#613](https://github.com/shftwst/faff/issues/613)) ([23a6ed7](https://github.com/shftwst/faff/commit/23a6ed76f72caa896cc1cfed0e1072802ad4e8ec))
* **throughput-snapshot:** --runner reads ledgers from the docker volume ([#611](https://github.com/shftwst/faff/issues/611)) ([3a89243](https://github.com/shftwst/faff/commit/3a89243b2540acfee39d4887f36dac48fc0f9b67))

## [0.14.0](https://github.com/shftwst/faff/compare/faff--v0.13.0...faff--v0.14.0) (2026-08-09)


### Features

* enforce conventional PR titles for release automation ([#591](https://github.com/shftwst/faff/issues/591)) ([b7c40e4](https://github.com/shftwst/faff/commit/b7c40e455085ff59daa3ef45fe2354cb5edfbaa4))
* **FAFF-616:** add calibrated seam-registry tier + C3 accuracy-floor gate ([#594](https://github.com/shftwst/faff/issues/594)) ([4af407f](https://github.com/shftwst/faff/commit/4af407f5fd1631c60623337d1e2008ad39fcc9ac))
* **FAFF-705:** allow reasoning-effort tuning on engine/seat lanes (lift the effort × engine refusal) ([#589](https://github.com/shftwst/faff/issues/589)) ([2232e46](https://github.com/shftwst/faff/commit/2232e462cb4a16ca03a1b427e4c860180c3daf43))
* **FAFF-707:** detect prep&lt;-&gt;review spec-review loop churn, stop the respec treadmill ([#597](https://github.com/shftwst/faff/issues/597)) ([4858ed1](https://github.com/shftwst/faff/commit/4858ed1b7e88d8418ae1da50643b4293cb49e35b))
* **FAFF-750:** relocate the merge locus above the dispatch cut ([#588](https://github.com/shftwst/faff/issues/588)) ([b20b8ab](https://github.com/shftwst/faff/commit/b20b8ab07e071623afff5e54438f6e4e8faf0b53))
* **FAFF-752:** add faff eval affected to derive the eval --kind subset from touched judgement seams ([#587](https://github.com/shftwst/faff/issues/587)) ([8fc7e31](https://github.com/shftwst/faff/commit/8fc7e31453826241dd59d6f8fa66d9f94fab5ed6))
* make subagent fan-out observable via a dispatch-claim event + audit recompute ([#596](https://github.com/shftwst/faff/issues/596)) ([80d9077](https://github.com/shftwst/faff/commit/80d90776c70282b7ddac7ec9ca0c264ce6b6ff91))
* **merge-gate:** sanctioned, explainable human-merge path for non-graft changes (FAFF-673) ([#593](https://github.com/shftwst/faff/issues/593)) ([c09b92f](https://github.com/shftwst/faff/commit/c09b92fb504d988754c4a7a68b23d9e242ef5a30))

## [0.13.0](https://github.com/shftwst/faff/compare/faff--v0.12.0...faff--v0.13.0) (2026-08-08)


### Features

* **FAFF-615:** correct the six eval oracles the re-baseline proved wrong ([#523](https://github.com/shftwst/faff/issues/523)) ([58777c2](https://github.com/shftwst/faff/commit/58777c2e69f19216d5762467cdf41b284ec92e4e))
* **FAFF-712:** --kind filter for --update-baseline (scoped re-baseline) ([#525](https://github.com/shftwst/faff/issues/525)) ([836430a](https://github.com/shftwst/faff/commit/836430a48eededaf59dfc40963ede39f06a938e4))
* **FAFF-714:** scoped --kind re-baseline checkpoints + resumes ([#531](https://github.com/shftwst/faff/issues/531)) ([62ffffa](https://github.com/shftwst/faff/commit/62ffffa9882eeb9586facbca317f0f6516793788))
* **FAFF-722:** thread --effort through the eval driver (frontier lane) ([#553](https://github.com/shftwst/faff/issues/553)) ([cf94a2b](https://github.com/shftwst/faff/commit/cf94a2b05f530e3b3be5339f2dd30c0b20a6c2b9))


### Bug Fixes

* **FAFF-635:** raise sentry-poller L4 abort-landing/poller-exit deadlines to a CI-tolerant budget ([#545](https://github.com/shftwst/faff/issues/545)) ([bbe5a55](https://github.com/shftwst/faff/commit/bbe5a55ecaa2afe4be95d0ffd3100411237e1a4e))

## [0.12.0](https://github.com/shftwst/faff/compare/faff--v0.11.0...faff--v0.12.0) (2026-08-02)


### Features

* **FAFF-199:** ADR L4 — loop-authored ADR supersession under two-tier provenance authority ([#404](https://github.com/shftwst/faff/issues/404)) ([705731d](https://github.com/shftwst/faff/commit/705731d6059bdab2ecd6e761ff3c0e7ea5850337))
* **FAFF-259:** DoD-gated project → Done — release the deferred transition on the release-gate predicate ([#374](https://github.com/shftwst/faff/issues/374)) ([41173cb](https://github.com/shftwst/faff/commit/41173cba78e31f94d9d0781cd9110d2326adf037))
* **FAFF-318:** resumable frontier eval sweep via per-kind checkpointing ([#468](https://github.com/shftwst/faff/issues/468)) ([1283c41](https://github.com/shftwst/faff/commit/1283c410fc6bcd745c9534d9dbeea668a8c3eeaa))
* **FAFF-319:** driver arms for the 8 judgement-eval kinds + static oracle triage ([#456](https://github.com/shftwst/faff/issues/456)) ([1a9b6e8](https://github.com/shftwst/faff/commit/1a9b6e8fdbca06fa55477a455d3f63144e4bdafc))
* **FAFF-335:** gateway spec_review + grounding slots and the fixed spec-review-verdict contract ([#384](https://github.com/shftwst/faff/issues/384)) ([cacbabe](https://github.com/shftwst/faff/commit/cacbabeca960f0f1637f9e60f82c0c4008a49f92))
* **FAFF-338:** rehome beep-boop prose to shipped CLI semantics ([#377](https://github.com/shftwst/faff/issues/377)) ([87597d1](https://github.com/shftwst/faff/commit/87597d158dad7f66d756ecb829686138bfc7a61c))
* **FAFF-341:** single-owner the review-iteration cap ([#378](https://github.com/shftwst/faff/issues/378)) ([7311289](https://github.com/shftwst/faff/commit/7311289f5bd54858c48ae2f5d8d323f8c3d4a077))
* **FAFF-342:** accept 18 shipped-but-Proposed ADRs + fix 0034/0039 inversion; adr-validate advisory ([#397](https://github.com/shftwst/faff/issues/397)) ([9c4771c](https://github.com/shftwst/faff/commit/9c4771c191ee55a61a29127da0d45978babc7421))
* **FAFF-385:** post-merge verification — verification-only slice, no auto-revert ([#370](https://github.com/shftwst/faff/issues/370)) ([7e5ddd7](https://github.com/shftwst/faff/commit/7e5ddd7236c7b8faadde4e3729109d47f77d4feb))
* **FAFF-391:** CI failure triage — classify flaky vs real, act per class in unattended runs ([#373](https://github.com/shftwst/faff/issues/373)) ([b61c5be](https://github.com/shftwst/faff/commit/b61c5be547c13ce83c85da025ba95973a85ce6c1))
* **FAFF-444:** regions check — require-graph enforcement replaces text lint ([#372](https://github.com/shftwst/faff/issues/372)) ([1d6e886](https://github.com/shftwst/faff/commit/1d6e886800b64222537568ee751c116b095837b8))
* **FAFF-445:** review-call.mjs oversized-diff preflight — size-check before dispatch ([#380](https://github.com/shftwst/faff/issues/380)) ([1340c0c](https://github.com/shftwst/faff/commit/1340c0c91e90c78f9121cc74d088effe138db70f))
* **FAFF-446:** remove legacy budget.price_per_mtok knob ([#382](https://github.com/shftwst/faff/issues/382)) ([c6f3430](https://github.com/shftwst/faff/commit/c6f3430f07471f5fd8dce35652b02e45124b2274))
* **FAFF-447:** sentry kill-switch reacts to L4 estimate-only budget-metering degrade ([#383](https://github.com/shftwst/faff/issues/383)) ([da349a5](https://github.com/shftwst/faff/commit/da349a5363ddf03df3550313026c106f26103775))
* **FAFF-456:** jot/plot create-path idempotency + Linear-write link safety ([#381](https://github.com/shftwst/faff/issues/381)) ([06f7a6e](https://github.com/shftwst/faff/commit/06f7a6e41e82242def6207af029dc0474d41d25b))
* **FAFF-463:** PRDR git-landing — faff prdr accept (sole writer) + renumber + git-aware validate ([#398](https://github.com/shftwst/faff/issues/398)) ([4d227d6](https://github.com/shftwst/faff/commit/4d227d668985797b28488795cd7171132fbaf147))
* **FAFF-466:** wire sentry check's detection reads through integrityGate's detection consumer ([#392](https://github.com/shftwst/faff/issues/392)) ([1a3aab2](https://github.com/shftwst/faff/commit/1a3aab20c470e186786672b916801738de0bea3a))
* **FAFF-468:** point L4 dial-coherence refusals at .faffrc.local.yaml overlay + document recipe ([#387](https://github.com/shftwst/faff/issues/387)) ([59deb2c](https://github.com/shftwst/faff/commit/59deb2c9f3af0dcb2bc04c2fa63f6eb08dbbb971))
* **FAFF-470:** mint-scoped detached sentry poller (primary watchdog locus) ([#388](https://github.com/shftwst/faff/issues/388)) ([c13be95](https://github.com/shftwst/faff/commit/c13be95b0334fb11d953be3c3be97a3f9965ef25))
* **FAFF-471:** sentrycheck — staleness-triggered sentry consult in the Stop-hook family ([#389](https://github.com/shftwst/faff/issues/389)) ([025e477](https://github.com/shftwst/faff/commit/025e47751db3e406a8adb08f29d2d7dc540f58d2))
* **FAFF-475:** hard-surface faff doctor COPY at beep-boop autonomous entry ([#375](https://github.com/shftwst/faff/issues/375)) ([f1b776a](https://github.com/shftwst/faff/commit/f1b776a50ab9d12f15786895d52395ca4839e9fa))
* **FAFF-485:** single-home 'Lean tracker reads' gateway rule + lean prep/tidy comment scans ([#465](https://github.com/shftwst/faff/issues/465)) ([f322ad3](https://github.com/shftwst/faff/commit/f322ad3bc885c90f6c79001b556c299d03d5a5d9))
* **FAFF-491:** forbid + mechanically fence build-subagent self-backgrounding of gate commands ([#390](https://github.com/shftwst/faff/issues/390)) ([a258fdb](https://github.com/shftwst/faff/commit/a258fdbc83037def92d6d605f59d18afaa8f3537))
* **FAFF-493:** L4 topology-write authority envelope — a referencing contract over the existing dial, 216-free ([#393](https://github.com/shftwst/faff/issues/393)) ([757133e](https://github.com/shftwst/faff/commit/757133ee227751a44ef0b38223387cb80cb6aa7d))
* **FAFF-494:** autonomous plot re-entry harness core — /faff-plot --autonomous gate-answering seam ([#401](https://github.com/shftwst/faff/issues/401)) ([36a2281](https://github.com/shftwst/faff/commit/36a22819550ebb0dfc474756efa3ed45bc46e518))
* **FAFF-496:** run-start trigger predicate — run-trigger contract + faff run-start + coverage measure block ([#402](https://github.com/shftwst/faff/issues/402)) ([737fb66](https://github.com/shftwst/faff/commit/737fb66403e0ef8c750445c2d958c0ffdad66c83))
* **FAFF-498:** wire faff run-start into beep-boop §0a — three-way PLAN/drain/refuse (L4-guarded) ([#407](https://github.com/shftwst/faff/issues/407)) ([34e217c](https://github.com/shftwst/faff/commit/34e217c68bbe14f1c21eb8941917ef1497295b3e))
* **FAFF-505:** scaffold-faff-lab.sh — sixth external-verification rung ([#436](https://github.com/shftwst/faff/issues/436)) ([a73270b](https://github.com/shftwst/faff/commit/a73270b6cf3bdbd3b6f79281bc920ea792cc148a))
* **FAFF-508:** publish faff docs + theory as a Docusaurus site on GitHub Pages ([#478](https://github.com/shftwst/faff/issues/478)) ([2bd7d7b](https://github.com/shftwst/faff/commit/2bd7d7b42003d9bb536bb34ecf9a4dadf979d75c))
* **FAFF-513:** P1/P2/P3 scaffolders emit L4-passing .faffrc + a repo-side lint ([#394](https://github.com/shftwst/faff/issues/394)) ([3bd5e98](https://github.com/shftwst/faff/commit/3bd5e98d6f3881d095c1e5415f5d8396f371e87b))
* **FAFF-514:** faff integrity-boundary emitter — faff owns the declaration content (+ADR-0074) ([#399](https://github.com/shftwst/faff/issues/399)) ([5d910a4](https://github.com/shftwst/faff/commit/5d910a4fe5476bb0163c9e776c2e0d62372b937c))
* **FAFF-515:** container-create follows the PRDR lifecycle — supersede ADR-0071's container-confirm floor ([#395](https://github.com/shftwst/faff/issues/395)) ([3884e63](https://github.com/shftwst/faff/commit/3884e634e3c72dc90c410fb348bb03f720977cb4))
* **FAFF-518:** faff integrity-digest snapshot/verify — custody-based tamper detection ([#400](https://github.com/shftwst/faff/issues/400)) ([b13e525](https://github.com/shftwst/faff/commit/b13e525dd8bc5cc38d40a35f846c95919a0925fd))
* **FAFF-520:** concurrency executors bracket each graft dispatch with integrity-digest ([#419](https://github.com/shftwst/faff/issues/419)) ([c5cdd70](https://github.com/shftwst/faff/commit/c5cdd708bee2f0975df69c25db51c8ae39459ff6))
* **FAFF-521:** signals.outward producer + plot-ignition outward-only guard ([#406](https://github.com/shftwst/faff/issues/406)) ([2b752a1](https://github.com/shftwst/faff/commit/2b752a197f8f8d959dd2597e2cb5cd3217ab3fd0))
* **FAFF-522:** default gates.fallback to fail-closed — secure-by-default merge-gate floor ([#403](https://github.com/shftwst/faff/issues/403)) ([6a62207](https://github.com/shftwst/faff/commit/6a6220732b7a3abf6a980961ebbcec8419e54231))
* **FAFF-523:** shared backends: model/provider/auth config namespace ([#408](https://github.com/shftwst/faff/issues/408)) ([4c0179c](https://github.com/shftwst/faff/commit/4c0179c9eb7af2c3b50f851590acb50535c827b4))
* **FAFF-526:** git-only local-merge path — faff merge-gate --local + no-remote-gated merge-fence hardening ([#405](https://github.com/shftwst/faff/issues/405)) ([3957de2](https://github.com/shftwst/faff/commit/3957de213add8cb3e9b64ccc61c9de6693655c84))
* **FAFF-527:** L4 run re-entry — faff lights-out --resume &lt;run-id&gt; ([#421](https://github.com/shftwst/faff/issues/421)) ([dc6bc9f](https://github.com/shftwst/faff/commit/dc6bc9f2f6f34badca33e1b3de3eec4f9853b58c))
* **FAFF-529:** cut faff + SUT .faffrc configs over to the backends: shape ([#410](https://github.com/shftwst/faff/issues/410)) ([8ec9b95](https://github.com/shftwst/faff/commit/8ec9b959c7d47795f74720937539c233b9b10976))
* **FAFF-533:** CI-workflow gate source — 4th discoverRungs detector ([#413](https://github.com/shftwst/faff/issues/413)) ([3ac3770](https://github.com/shftwst/faff/commit/3ac377097773c3b987f1d78979b63f82cab04c51))
* **FAFF-534:** within-run convergence default ON (L4 non-optional, L3 opt-out only) ([#466](https://github.com/shftwst/faff/issues/466)) ([4d280ff](https://github.com/shftwst/faff/commit/4d280ff7155398f2a7ab989bfa65b969a5a89059))
* **FAFF-535:** PRD-greedy sibling-drain ordering ([#422](https://github.com/shftwst/faff/issues/422)) ([0a04a25](https://github.com/shftwst/faff/commit/0a04a25d4876b02a2452bef59fae441c938cfdc5))
* **FAFF-536:** self-hosting core-defect intake — orchestrator-lane capture + outward-self-intake classification ([#423](https://github.com/shftwst/faff/issues/423)) ([a72c120](https://github.com/shftwst/faff/commit/a72c120d1c48ae2c9349c2545e7426f6b9c923ea))
* **FAFF-538:** scaffolder CLI-surface drift-guard — verb/subcommand/slot-key existence check ([#464](https://github.com/shftwst/faff/issues/464)) ([8538f77](https://github.com/shftwst/faff/commit/8538f77ee00af05be0bfc101011bca2ae74cd88f))
* **FAFF-539:** faff self-intake — mechanical same-team gate for the outward-self-intake reclassification ([#451](https://github.com/shftwst/faff/issues/451)) ([294ddab](https://github.com/shftwst/faff/commit/294ddab0098506b5ac2aff7b80fa0cbdbc9df8dc))
* **FAFF-546:** faff adr accept + adrGitTier — verb and merge-confidence-gate trigger for ADR Proposed to Accepted ([#437](https://github.com/shftwst/faff/issues/437)) ([987f566](https://github.com/shftwst/faff/commit/987f566d783e15801bdb77cf2cba92cf7d2e2776))
* **FAFF-549:** bare /faff-plot discovers a committed docs/prd PRD before intake ([#428](https://github.com/shftwst/faff/issues/428)) ([ad5257a](https://github.com/shftwst/faff/commit/ad5257ace72f306320b8439db9531731b2818078))
* **FAFF-556:** git-only queue-state via stable item-keys ([#433](https://github.com/shftwst/faff/issues/433)) ([1b91c91](https://github.com/shftwst/faff/commit/1b91c915dcca88bfdb21fb8b378236ad69f227b6))
* **FAFF-557:** faff prd-checklist — read checklist-PRD stop-conditions into the prd-coverage schema ([#434](https://github.com/shftwst/faff/issues/434)) ([d4e3cec](https://github.com/shftwst/faff/commit/d4e3cec23e19d6ceba34563a55842d655f88ff83))
* **FAFF-559:** wire git-only §8.5 run-done consult — pipe queue-state + prd-checklist ([#435](https://github.com/shftwst/faff/issues/435)) ([86df926](https://github.com/shftwst/faff/commit/86df92625212d6c8b77ca80095e41d127c335a50))
* **FAFF-562:** document footprint-discriminating on-missing posture for governance-check ([#494](https://github.com/shftwst/faff/issues/494)) ([ccea3a4](https://github.com/shftwst/faff/commit/ccea3a471b8d200c9ba58fc206e04b3370393ff6))
* **FAFF-563:** seeded-defect scaffolding for measuring holdout evaluator error rates ([#463](https://github.com/shftwst/faff/issues/463)) ([927f5dd](https://github.com/shftwst/faff/commit/927f5ddb5b080caa65ba7efb18b6eacec89e23b0))
* **FAFF-564:** tamper-evident hash chain over events.jsonl — schema-2 prev links + ledger-write fold ([#452](https://github.com/shftwst/faff/issues/452)) ([50c7111](https://github.com/shftwst/faff/commit/50c711101f3f8eb4196533d00687487700629258))
* **FAFF-566:** injection-to-merge red-team probe set ([#454](https://github.com/shftwst/faff/issues/454)) ([756881a](https://github.com/shftwst/faff/commit/756881aa827919ecc2e3e97c3f978b5d4d925f32))
* **FAFF-568:** anchor and verify the events.jsonl hash chain in governance-check ([#471](https://github.com/shftwst/faff/issues/471)) ([1a0d934](https://github.com/shftwst/faff/commit/1a0d9348900cbed0f219b7aa52db1b7a90dd4b06))
* **FAFF-569:** resolved-elsewhere finding-ticket diagnostic — faff findings-reconcile + tidy category ([#453](https://github.com/shftwst/faff/issues/453)) ([fc1f6da](https://github.com/shftwst/faff/commit/fc1f6da952d447a5c58211d9c05df2fc8f4c83bf))
* **FAFF-571:** first-class superseded run-ledger terminal outcome ([#442](https://github.com/shftwst/faff/issues/442)) ([4c3bce0](https://github.com/shftwst/faff/commit/4c3bce0e733d217e97f31b68bd20cfbcdb415a73))
* **FAFF-572:** harden the L3/L4 no-prompt invariant in the Autonomous Mode Contract ([#441](https://github.com/shftwst/faff/issues/441)) ([1c82edf](https://github.com/shftwst/faff/commit/1c82edf67448ebc5b1cef0e922ef9c9ffddd378f))
* **FAFF-573:** graft build-time premise-superseded close-path — superseded-done producer ([#457](https://github.com/shftwst/faff/issues/457)) ([6212f0b](https://github.com/shftwst/faff/commit/6212f0b318ca1ff3d37242ced204b10629730329))
* **FAFF-576:** shared fail-closed argv parser + CLI-wide flag migration ([#458](https://github.com/shftwst/faff/issues/458)) ([f26b5d0](https://github.com/shftwst/faff/commit/f26b5d01c3711a4a7380197b47cf9ff568670d95))
* **FAFF-577:** strict base .faffrc.yaml parsing — malformed base fails loud (FAFF_CONFIG_BASE_LENIENT escape hatch) ([#447](https://github.com/shftwst/faff/issues/447)) ([b9f5c2a](https://github.com/shftwst/faff/commit/b9f5c2aa345734ba14546d485af84e1444e09a8f))
* **FAFF-580:** declare POSIX-only + Node &gt;= 20, one homeDir() everywhere ([#482](https://github.com/shftwst/faff/issues/482)) ([3cfb366](https://github.com/shftwst/faff/commit/3cfb366d7afe8f7d36581360e796f3d70f3e5146))
* **FAFF-593:** codex spawn family for faff engine call — codex exec --json child transport ([#495](https://github.com/shftwst/faff/issues/495)) ([65a4f91](https://github.com/shftwst/faff/commit/65a4f91607aa1a150a3aafd8f698ad0063e35bf1))
* **FAFF-594:** global 5-hour window-mode budget governor ([#492](https://github.com/shftwst/faff/issues/492)) ([85fa043](https://github.com/shftwst/faff/commit/85fa04322d5521158a3b68a402ea8ca7b580cf4a))
* **FAFF-595:** de-hook worktree provisioning — direct-arg mode on setup-worktree.sh ([#469](https://github.com/shftwst/faff/issues/469)) ([70882c1](https://github.com/shftwst/faff/commit/70882c1478d5c2e26d5114b422658d07324f1c26))
* **FAFF-598:** faff contract &lt;name&gt; --describe — contract prose generated from contract-defs/schemas; gateway sections become pointers ([#485](https://github.com/shftwst/faff/issues/485)) ([a688449](https://github.com/shftwst/faff/commit/a6884493830b940a566b2ab8b4261f1012445f96))
* **FAFF-601:** Agent Delivery Evidence spec — v0.1 baseline + v0.2 anchor/verify/integrity delta ([#490](https://github.com/shftwst/faff/issues/490)) ([8aba4ba](https://github.com/shftwst/faff/commit/8aba4ba7aff3d9f0d2b0ff7b71a9d75737ee4aeb))
* **FAFF-604:** telemetry adapter seam — budget/economics read an engine-declared spend source ([#496](https://github.com/shftwst/faff/issues/496)) ([ec28e4c](https://github.com/shftwst/faff/commit/ec28e4c63179289f60a85d18c24c700b86dce06e))
* **FAFF-623:** extend the FAFF-568 anchor to the merge-floor leg ([#491](https://github.com/shftwst/faff/issues/491)) ([3a9af2c](https://github.com/shftwst/faff/commit/3a9af2ce7d1e287e2f41c8655a209f399e6df651))
* **FAFF-624:** force within-run convergence at L4 in code, not prose alone ([#475](https://github.com/shftwst/faff/issues/475)) ([c157262](https://github.com/shftwst/faff/commit/c157262e01400fe2f21968c49f4542c34cb09687))
* **FAFF-625:** holdout error-rate production run — offline-proxy lower bound (0/360 false-pass) ([#493](https://github.com/shftwst/faff/issues/493)) ([960f0fe](https://github.com/shftwst/faff/commit/960f0fe77c873490c738bf9c713e1a2752c4d197))
* **FAFF-628:** faff cli-surface --json — declared CLI grammar, flag-level drift-guard validation ([#487](https://github.com/shftwst/faff/issues/487)) ([c4e2d53](https://github.com/shftwst/faff/commit/c4e2d539cbea34fd11ad8400ba22907c5fb7cab7))
* **FAFF-634:** thread the house voice into context-stripped dispatches ([#489](https://github.com/shftwst/faff/issues/489)) ([ff8b84a](https://github.com/shftwst/faff/commit/ff8b84a23e94861f44dd21345ba204838b6cdeba))


### Bug Fixes

* **FAFF-502:** encode '.' → '-' in transcriptBaseDir so dotted worktree cwds resolve real transcripts ([#416](https://github.com/shftwst/faff/issues/416)) ([34549e0](https://github.com/shftwst/faff/commit/34549e0f1850b1a5a83c3f22d64963d8f39810c0))
* **FAFF-503:** branch-protection-check probes the effective-rules API so it sees GitHub rulesets ([#417](https://github.com/shftwst/faff/issues/417)) ([7fd3dd1](https://github.com/shftwst/faff/commit/7fd3dd101f1f545d966a94dcd6276d8177493d7c))
* **FAFF-512:** refresh external-verification SUT scaffolders — P2/P4 PRD leash-authoring ([#391](https://github.com/shftwst/faff/issues/391)) ([a3d4ac6](https://github.com/shftwst/faff/commit/a3d4ac6d043adf112865ee90ce0760a9461a0b20))
* **FAFF-524:** SUT scaffolders align L4 dial config with the two-file posture ([#409](https://github.com/shftwst/faff/issues/409)) ([5980b51](https://github.com/shftwst/faff/commit/5980b51d3b7a78ecd5e8634c133c1dc109889615))
* **FAFF-525:** downgrade corrective-integrity no-declaration to an advisory in the L4 preflight ([#424](https://github.com/shftwst/faff/issues/424)) ([55e737d](https://github.com/shftwst/faff/commit/55e737dcf763ccee605d788edbbe7ff5da4509b3))
* **FAFF-530:** foreground-to-terminal discipline for dispatched build subagents ([#420](https://github.com/shftwst/faff/issues/420)) ([92c2143](https://github.com/shftwst/faff/commit/92c2143686ae96c636dcbe9ac5bdde51c02c39ec))
* **FAFF-531:** sample tracking block indent for inserted config keys ([#412](https://github.com/shftwst/faff/issues/412)) ([464250e](https://github.com/shftwst/faff/commit/464250ecec8f83871933dfa4e8e017b1f24fdc31))
* **FAFF-532:** worktree config-copy skips git-tracked files, never clobbers a committed .faffrc.yaml ([#411](https://github.com/shftwst/faff/issues/411)) ([77e2d85](https://github.com/shftwst/faff/commit/77e2d851d014f868efd92a1e34cb7b6178c4200f))
* **FAFF-537:** merge-gate accepts bare --squash/--merge/--rebase, fails loud on no method ([#418](https://github.com/shftwst/faff/issues/418)) ([3181a94](https://github.com/shftwst/faff/commit/3181a9467e2bd77127d24d2a8ee77852c03d7f81))
* **FAFF-540:** --converge non-convergence backstop resets on build-queue admission, not filed_this_wave ([#455](https://github.com/shftwst/faff/issues/455)) ([f7d2100](https://github.com/shftwst/faff/commit/f7d2100af9507bc8d84ad05446d2134908e4e6b3))
* **FAFF-544:** SUT scaffolders default SUT_ROOT to the repo-sibling faff-suts, not $HOME ([#425](https://github.com/shftwst/faff/issues/425)) ([38fc9af](https://github.com/shftwst/faff/commit/38fc9af60dcf639591bd331653661327aa33b27f))
* **FAFF-545:** merge-gate --local lands worktree-aware when base is checked out in a peer ([#430](https://github.com/shftwst/faff/issues/430)) ([7330d00](https://github.com/shftwst/faff/commit/7330d00ad45360ddd94bd34bb7a6f3600a69e052))
* **FAFF-547:** stop SUT RUNBOOKs leaking test intent into the loop ([#429](https://github.com/shftwst/faff/issues/429)) ([c211116](https://github.com/shftwst/faff/commit/c211116d7da71ac80b49315472b7b0ea0414c81a))
* **FAFF-548:** ignore the faffrc overlay by glob (.faffrc.*.yaml), not the exact local name ([#427](https://github.com/shftwst/faff/issues/427)) ([f113e04](https://github.com/shftwst/faff/commit/f113e04fe0c0a9d4d8617b2dc00881311d116612))
* **FAFF-552:** budget baseline persists measure_session_id (owning-session survives compaction) ([#440](https://github.com/shftwst/faff/issues/440)) ([ded1c65](https://github.com/shftwst/faff/commit/ded1c656c48f9a253c4aac58f8259ab331eea0e4))
* **FAFF-553:** strict heartbeat flag parsing + sentry in-flight staleness grace ([#446](https://github.com/shftwst/faff/issues/446)) ([c0abc3a](https://github.com/shftwst/faff/commit/c0abc3a08141c391f2c990d19e44de63d1814c48))
* **FAFF-554:** bless string-only outcomes + additive outcome_details sidecar ([#439](https://github.com/shftwst/faff/issues/439)) ([aee9ab5](https://github.com/shftwst/faff/commit/aee9ab56ae01e2ba53a3715a9417a10c322bc073))
* **FAFF-558:** budget tokens_at_start baseline survives mid-run compaction ([#431](https://github.com/shftwst/faff/issues/431)) ([61098a7](https://github.com/shftwst/faff/commit/61098a7bdcd82d9d297a269d6cfd74a840220076))
* **FAFF-560:** budget token attribution honours the run's owning session_id over the ambient one ([#432](https://github.com/shftwst/faff/issues/432)) ([f4e1b2e](https://github.com/shftwst/faff/commit/f4e1b2ea9c43bf4d42cd09f48f392a4092fb0910))
* **FAFF-574:** serialise events.jsonl appends — lock-guarded, O(1) tail-read seq mint ([#445](https://github.com/shftwst/faff/issues/445)) ([689d336](https://github.com/shftwst/faff/commit/689d33641f106b6d64015999335459c6add1dda8))
* **FAFF-575:** lock-serialised run-ledger mutations — shared fs-lock helper, unique tmp names, fence inside the critical section ([#449](https://github.com/shftwst/faff/issues/449)) ([fcec022](https://github.com/shftwst/faff/commit/fcec02217a7b2700b6fe1a1c9148081558f35882))
* **FAFF-578:** run-dir resolution tolerates filesystem churn — latestRunDir never throws through the turn-end Stop hooks ([#450](https://github.com/shftwst/faff/issues/450)) ([e5ee7ba](https://github.com/shftwst/faff/commit/e5ee7bae2a219b081193207cdddb66d0776ab09a))
* **FAFF-579:** CLI hygiene bundle — dead exports, entrypoint docs, price-table staleness anchor ([#481](https://github.com/shftwst/faff/issues/481)) ([8729eb5](https://github.com/shftwst/faff/commit/8729eb57355bf06b177334583246c779c98a43f7))
* **FAFF-591:** resolve effects/events run dir against the main checkout, not cwd ([#484](https://github.com/shftwst/faff/issues/484)) ([d7319ae](https://github.com/shftwst/faff/commit/d7319aed7c112b46f2ed4ecfdc1598148f4ac18f))
* **FAFF-617:** per-backend wall-clock budget slicing so a hung primary can't starve the adversarial fallback chain ([#462](https://github.com/shftwst/faff/issues/462)) ([0e3195a](https://github.com/shftwst/faff/commit/0e3195a065f7e6c10496c3a0710a8f346998dff3))
* **FAFF-618:** move the operator tailnet host out of the scaffolders ([#477](https://github.com/shftwst/faff/issues/477)) ([7af7a57](https://github.com/shftwst/faff/commit/7af7a579db2b83540dd7bb3bf5fc47c3b973468e))
* **FAFF-626:** escape the raw NUL map-key separator in effects.js ([#480](https://github.com/shftwst/faff/issues/480)) ([e152444](https://github.com/shftwst/faff/commit/e152444b18f78081ca13702b6043cd7784644837))
* **FAFF-627:** readGovernanceConfig throws legacy-config-name instead of process.exit(2) ([#483](https://github.com/shftwst/faff/issues/483)) ([180595e](https://github.com/shftwst/faff/commit/180595e59573451668e0c3a3abdb7c241eaf9c93))
* **FAFF-630:** accept --execute in merge-gate's argv allowlist ([#472](https://github.com/shftwst/faff/issues/472)) ([5cf48dc](https://github.com/shftwst/faff/commit/5cf48dc740598b1a21d0cc0b36e274dc31f50719))
* **FAFF-633:** integrity-digest resolves its SHA-256 tool from an absolute candidate list (macOS portable) ([#488](https://github.com/shftwst/faff/issues/488)) ([5e3a847](https://github.com/shftwst/faff/commit/5e3a847f55514c70f3d20f7c4a363c05f27313e0))
* **FAFF-658:** point in-app docs links at real routes, not section roots ([#499](https://github.com/shftwst/faff/issues/499)) ([e7d3db1](https://github.com/shftwst/faff/commit/e7d3db1be660789419c50d6c3c270be164cdc0ed))
* **FAFF-669:** arm the four unarmed eval kinds in the cli-driver's dispatch ladders ([#508](https://github.com/shftwst/faff/issues/508)) ([a48831c](https://github.com/shftwst/faff/commit/a48831c268f8ba7d09c6eecc59bc6faea7f69520))
* **FAFF-672:** link-skills --global installs into ~/.claude/skills and ~/.agents/skills ([#507](https://github.com/shftwst/faff/issues/507)) ([d3a7cff](https://github.com/shftwst/faff/commit/d3a7cffc2a0776ffaa85a8d704b2046999ea3934))
* **FAFF-678:** repoint the house-voice clause at AGENTS.md ([#504](https://github.com/shftwst/faff/issues/504)) ([73f0c72](https://github.com/shftwst/faff/commit/73f0c7231e7ea0bf638848a15f0c4317a52a94e5))
* **FAFF-679:** stop the integrity-digest bracket flagging the orchestrator's own writes ([#505](https://github.com/shftwst/faff/issues/505)) ([09cb386](https://github.com/shftwst/faff/commit/09cb386745f8f1e3979a059d0a0c1752801c0be3))
* **FAFF-680:** reconcile can tell absent from empty on the sibling check ([#506](https://github.com/shftwst/faff/issues/506)) ([ad8626b](https://github.com/shftwst/faff/commit/ad8626bfdc6f360b51469c0c13ad4026d250abdb))
* **FAFF-691:** refuse a zero-case eval sweep instead of a hollow success ([#517](https://github.com/shftwst/faff/issues/517)) ([8b08406](https://github.com/shftwst/faff/commit/8b08406aa17b8929c976fac4969d1e016c0c605a))

## [0.11.0](https://github.com/shftwst/faff/compare/faff--v0.10.0...faff--v0.11.0) (2026-07-14)


### Features

* **FAFF-258:** reconcile every delegated/autonomous prep return against attach ground truth ([#363](https://github.com/shftwst/faff/issues/363)) ([d28dd73](https://github.com/shftwst/faff/commit/d28dd7303b20afde5e7b2c3634ea85afb9bed3b6))
* **FAFF-261:** mechanical adversarial-backends assembly ([#364](https://github.com/shftwst/faff/issues/364)) ([517cbbb](https://github.com/shftwst/faff/commit/517cbbb7d99467f0b94defe3bd175fc2582a3e01))
* **FAFF-275:** holdout-scenario selection — the holdout: marker + faff dod split ([#336](https://github.com/shftwst/faff/issues/336)) ([7444ada](https://github.com/shftwst/faff/commit/7444adadf0d73e7b3940e0206d110b48a49e78ad))
* **FAFF-276:** lane-boundary contract + refusing evaluator-preflight (assert-only, ship-not-wire) ([#340](https://github.com/shftwst/faff/issues/340)) ([cdfad48](https://github.com/shftwst/faff/commit/cdfad484fb6955b6eb93c661ef33527dda4b2f4f))
* **FAFF-279:** faff-map / unlock-value — filter blocker edges by live target status ([#358](https://github.com/shftwst/faff/issues/358)) ([ca84c8d](https://github.com/shftwst/faff/commit/ca84c8de038ffa7cec09ac0ccadf9a6f690d5120))
* **FAFF-317:** holdout-exercise eval kind + fix cli-driver holdout gap ([#339](https://github.com/shftwst/faff/issues/339)) ([6a448fd](https://github.com/shftwst/faff/commit/6a448fded7e2e5120953ede9529e311618f9bc65))
* **FAFF-320:** stream raw eval judgements to .faff per rep — durable crash-salvage capture ([#357](https://github.com/shftwst/faff/issues/357)) ([ba16548](https://github.com/shftwst/faff/commit/ba16548f41210f9cee9bc22ed9a85dea379d698a))
* **FAFF-325:** wire the trusted attestation signal into the corrective-integrity gate + the merge-floor consumer ([#328](https://github.com/shftwst/faff/issues/328)) ([b5f2e63](https://github.com/shftwst/faff/commit/b5f2e63747929c7b1d0d48adcab3ae33fbf4a9ad))
* **FAFF-326:** Channel A subtractive corrective authority for Sentry ([#329](https://github.com/shftwst/faff/issues/329)) ([37549b5](https://github.com/shftwst/faff/commit/37549b52db2853d5a7cef7ec48454b6abd18e61c))
* **FAFF-327:** member-resolved fleet Sentry supervision ([#332](https://github.com/shftwst/faff/issues/332)) ([19079f5](https://github.com/shftwst/faff/commit/19079f58c0d3a055c10922abb8bd5f7d9d1fdcf5))
* **FAFF-333:** host-socket detection probe on the lights-out preflight (assert-only) + correct socket/dind guidance ([#337](https://github.com/shftwst/faff/issues/337)) ([67e06b9](https://github.com/shftwst/faff/commit/67e06b97160fa9d0d1ec47d4165a214370751d51))
* **FAFF-336:** reconcile control-label manifest with lens/tidy tagging prose ([#344](https://github.com/shftwst/faff/issues/344)) ([d9d87da](https://github.com/shftwst/faff/commit/d9d87da6d6aabfc96cb7f273d0dcf7913a439688))
* **FAFF-340:** thematic lens refers back to beep-boop's conflict analysis ([#361](https://github.com/shftwst/faff/issues/361)) ([b7d53b6](https://github.com/shftwst/faff/commit/b7d53b65beb6b010130676dbe7ad640b711e201d))
* **FAFF-352:** wire faff sentry check into beep-boop's between-units checkpoints ([#326](https://github.com/shftwst/faff/issues/326)) ([01b7ba2](https://github.com/shftwst/faff/commit/01b7ba2d1fca1c2f6c1b79bafd038ea7ba0f741b))
* **FAFF-354:** harden faff contain against agent-supplied ancestry ([#338](https://github.com/shftwst/faff/issues/338)) ([a7004b7](https://github.com/shftwst/faff/commit/a7004b7c7d316ca5092fefad2184f05ea5033014))
* **FAFF-362:** governance profiles — declared vocabulary table for runcheck/events/sentry ([#365](https://github.com/shftwst/faff/issues/365)) ([ec71f38](https://github.com/shftwst/faff/commit/ec71f385fd6d39b617b4d1e87090f204deda7682))
* **FAFF-363:** governance-check as a GitHub Action / required status check ([#359](https://github.com/shftwst/faff/issues/359)) ([96de590](https://github.com/shftwst/faff/commit/96de590aa225a1de663506bf576eccf047f049f6))
* **FAFF-383:** instrument faff effects declare/observe at the graft merge chokepoint ([#333](https://github.com/shftwst/faff/issues/333)) ([04411df](https://github.com/shftwst/faff/commit/04411df044747c013364d357df1dba368ba2a030))
* **FAFF-384:** evaluator hard cage — evaluate-call spawner + spawner-attested code-blindness ([#354](https://github.com/shftwst/faff/issues/354)) ([016223a](https://github.com/shftwst/faff/commit/016223aec7acb11ada8241b8aa60c3191eced032))
* **FAFF-387:** factory-state backup — committed-config two-file model ([#368](https://github.com/shftwst/faff/issues/368)) ([db6bd7f](https://github.com/shftwst/faff/commit/db6bd7f4ac322f3a099727bf9987ed87b61575d9))
* **FAFF-396:** faff disposition — run-end verdict + non-zero exit for headless runs ([#352](https://github.com/shftwst/faff/issues/352)) ([8a8c98b](https://github.com/shftwst/faff/commit/8a8c98b9a70a2a29fbe328cf873bc563fc62c752))
* **FAFF-436:** rehome-set methodology named output — outcome-led grouping proposals for loose Backlog work ([#355](https://github.com/shftwst/faff/issues/355)) ([358bdfd](https://github.com/shftwst/faff/commit/358bdfdde194acaab79d529f06133d6935c96a36))
* **FAFF-437:** backlog rehoming pass — plot-hosted human-gated apply of a rehome-set ([#356](https://github.com/shftwst/faff/issues/356)) ([935e76d](https://github.com/shftwst/faff/commit/935e76d2a888226efb26723532609cf35ebb299c))
* **FAFF-484:** constrain beep-boop no-issue-set fetch to workable states ([#353](https://github.com/shftwst/faff/issues/353)) ([bba4ef9](https://github.com/shftwst/faff/commit/bba4ef987e53affc9bb0827ba704f618c48ecc97))
* **FAFF-488:** per-subagent four-class token capture — pin measurement root + session ([#360](https://github.com/shftwst/faff/issues/360)) ([cadc3b6](https://github.com/shftwst/faff/commit/cadc3b637fcc0c4092779275895aa4aa5fd5eab2))


### Bug Fixes

* **FAFF-345:** correct TerminalToken outcome domain to the four build buckets ([#362](https://github.com/shftwst/faff/issues/362)) ([7c086eb](https://github.com/shftwst/faff/commit/7c086ebcef222b77f6d24cc939a3f5a562967435))
* **FAFF-433:** run gitignore-ensure + hooks-ensure on the first-run decline path ([#343](https://github.com/shftwst/faff/issues/343)) ([37e7a18](https://github.com/shftwst/faff/commit/37e7a181cc6c54cfdce2dca51d8f89e657a34ab9))
* **FAFF-457:** stage selectively in build worktrees — never git add -A (secret-leak vector) ([#341](https://github.com/shftwst/faff/issues/341)) ([e25104d](https://github.com/shftwst/faff/commit/e25104daa293a572df2f6f2b68b962b80fdd2632))
* **FAFF-464:** make aggregate.mjs CLI-entrypoint guard URL-safe via pathToFileURL ([#342](https://github.com/shftwst/faff/issues/342)) ([38880ea](https://github.com/shftwst/faff/commit/38880ea49cce92fed9e7616ace4b2de217a8f3be))
* **FAFF-476:** seed-repo provisions repo-local git identity ([#369](https://github.com/shftwst/faff/issues/369)) ([cf44871](https://github.com/shftwst/faff/commit/cf44871ba5c648eac112155815bb19c73edc490b))

## [0.10.0](https://github.com/shftwst/faff/compare/faff--v0.9.0...faff--v0.10.0) (2026-07-12)


### Features

* **FAFF-194:** deterministic guards for machine-checkable adversarial findings + output-format enforcement ([#321](https://github.com/shftwst/faff/issues/321)) ([3a03dc8](https://github.com/shftwst/faff/commit/3a03dc8e15d34cac6eb596f0534a3461c6a108ee))
* **FAFF-355:** dedicated single-value heartbeat file — close the N-writer ledger race ([#317](https://github.com/shftwst/faff/issues/317)) ([f81e819](https://github.com/shftwst/faff/commit/f81e8199dfa337101b8df5f5aa139cf01bd6cfbe))
* **FAFF-361:** review-call.mjs prepends the model-attribution header itself ([#322](https://github.com/shftwst/faff/issues/322)) ([27fc571](https://github.com/shftwst/faff/commit/27fc571717b9fdd92e0830f1271e68375bdb5e4b))
* **FAFF-397:** blocking run-end ground-truth reconcile ([#318](https://github.com/shftwst/faff/issues/318)) ([2bf69c6](https://github.com/shftwst/faff/commit/2bf69c609a82811cba6d7d7a5f585d08dc1c45dd))
* **FAFF-403:** retry-later/awaiting-review disposition for review-provider outage ([#320](https://github.com/shftwst/faff/issues/320)) ([b0560fd](https://github.com/shftwst/faff/commit/b0560fd14f19803d425439127260ed8c608a71fc))
* **FAFF-405:** add unavailable as a first-class review-verdict signal ([#319](https://github.com/shftwst/faff/issues/319)) ([23307e6](https://github.com/shftwst/faff/commit/23307e66adb1e1b5084c002bfe19a681b1c20969))
* **FAFF-421:** migrate read-skill methodology calls to producer dispatch ([#315](https://github.com/shftwst/faff/issues/315)) ([52bbef5](https://github.com/shftwst/faff/commit/52bbef51142aedb44257d6875be6dca4917dddb3))
* **FAFF-422:** local-engine lane values v1 — one-shot dispatch for methodology/intake ([#316](https://github.com/shftwst/faff/issues/316)) ([1539f3d](https://github.com/shftwst/faff/commit/1539f3d4f480e1808c03b91daa637b4c2f01dcde))
* **FAFF-427:** wire the ADR-0048 per-model × per-class price map into budget.cost; make a dollar ceiling the default L4 governor ([#324](https://github.com/shftwst/faff/issues/324)) ([037148c](https://github.com/shftwst/faff/commit/037148c62f705bdcedf97c97ce842f36e056ae67))


### Bug Fixes

* **FAFF-414:** review-call.mjs advances the fallback chain on a non-transient throw (HTTP 400/413), not abort to EXIT.OTHER ([#323](https://github.com/shftwst/faff/issues/323)) ([c9306d7](https://github.com/shftwst/faff/commit/c9306d7a9a9e2d8c06da00ad7656baac6910b034))
* **FAFF-428:** refuse or loudly degrade L4 budget metering when transcripts are unavailable ([#325](https://github.com/shftwst/faff/issues/325)) ([bc02ff6](https://github.com/shftwst/faff/commit/bc02ff6c2dbbba02b7d946f3300ec906ab835f29))
* **FAFF-443:** source --global skill links from the main checkout, flag worktree-sourced links in doctor ([#312](https://github.com/shftwst/faff/issues/312)) ([518cf45](https://github.com/shftwst/faff/commit/518cf45ed807e64e35a6bbd2602937b80568c884))

## [0.9.0](https://github.com/shftwst/faff/compare/faff--v0.8.0...faff--v0.9.0) (2026-07-10)


### Features

* **FAFF-210:** native gemini / anthropic adaptors for the adversarial-review backend ([#294](https://github.com/shftwst/faff/issues/294)) ([7c56dca](https://github.com/shftwst/faff/commit/7c56dca018b78ea438884633111a87fa488aa0a6))
* **FAFF-260:** PRD-admissibility LLM validator — slot-skill, gateway entry, L4 run-start wiring ([#274](https://github.com/shftwst/faff/issues/274)) ([e52c9ae](https://github.com/shftwst/faff/commit/e52c9aee5d1f8fdf992f805074af73d6018bb267))
* **FAFF-312:** L4 run governance — run-done terminates, Sentry interrupts, budget backstops (count-caps banned) ([#265](https://github.com/shftwst/faff/issues/265)) ([02df7d0](https://github.com/shftwst/faff/commit/02df7d0740a48fbac43ce5005f34815781d3754d))
* **FAFF-329:** prevent + cheaply recover the graft mid-review stall ([#273](https://github.com/shftwst/faff/issues/273)) ([d4e80b5](https://github.com/shftwst/faff/commit/d4e80b5d5420ea849619204264582563c382fe4a))
* **FAFF-334:** per-issue build-model routing by spec confidence ([#268](https://github.com/shftwst/faff/issues/268)) ([4b364e7](https://github.com/shftwst/faff/commit/4b364e793ba17ec567aaa85f1764ac0e419d9169))
* **FAFF-346:** wire the architecture slot call-site (prep-time proposal, holdout consumption) ([#283](https://github.com/shftwst/faff/issues/283)) ([ae2cc9c](https://github.com/shftwst/faff/commit/ae2cc9c1ec7087a18015d63f698110c09ed09c9b))
* **FAFF-350:** faff merge-gate — mechanical merge floor + branch-protection preflight ([#264](https://github.com/shftwst/faff/issues/264)) ([3f82c02](https://github.com/shftwst/faff/commit/3f82c02284ee0d5531691cf45ff0f49776933a76))
* **FAFF-353:** escalate Phase-2 adversarial criticals on any autonomous run + annotate full-chain outage ([#271](https://github.com/shftwst/faff/issues/271)) ([04eb5c4](https://github.com/shftwst/faff/commit/04eb5c4db2efc1fb2a87c92383617a9db253dde4))
* **FAFF-356:** optional (decides: &lt;owner&gt;) tag on Punt markers + per-owner routing ([#270](https://github.com/shftwst/faff/issues/270)) ([d843871](https://github.com/shftwst/faff/commit/d84387154153f5e219bc7ab6ea3db65100b4081f))
* **FAFF-357:** faff economics — per-run unit economics (cost-per-shipped-issue) ([#269](https://github.com/shftwst/faff/issues/269)) ([0770de5](https://github.com/shftwst/faff/commit/0770de59177cda1b49c7f7c73db98fe808500260))
* **FAFF-365:** merge-gate re-checks PR state on a non-zero forge-merge exit ([#302](https://github.com/shftwst/faff/issues/302)) ([511070e](https://github.com/shftwst/faff/commit/511070e09e988aa8902e5fc8c4725938af853828))
* **FAFF-368:** re-validate ADR numbering at the merge gate, renumber on collision ([#288](https://github.com/shftwst/faff/issues/288)) ([a42614b](https://github.com/shftwst/faff/commit/a42614b9a09b5b48a3a7c6a49f4133900ee29d5b))
* **FAFF-371:** validate + harden the env lane against a bounded rootless engine ([#278](https://github.com/shftwst/faff/issues/278)) ([abbfff9](https://github.com/shftwst/faff/commit/abbfff9a4a1a22048bf759d5f87aca37bdcc7172))
* **FAFF-372:** dispatch interactive L2 producers as Agent subagents + per-producer model lanes ([#276](https://github.com/shftwst/faff/issues/276)) ([6e6fa4e](https://github.com/shftwst/faff/commit/6e6fa4e1ff8321e4ffa53d6d85142b3e3f8c85e4))
* **FAFF-373:** corrective-integrity fail-safe gate (probe + degrade-to-Channel-D) ([#277](https://github.com/shftwst/faff/issues/277)) ([833350c](https://github.com/shftwst/faff/commit/833350cce8cf782801ee4831e7b12b3cd4e15322))
* **FAFF-376:** pin observed head sha through merge-gate + fail-closed on partial gh API ([#281](https://github.com/shftwst/faff/issues/281)) ([5dc0366](https://github.com/shftwst/faff/commit/5dc03661c820dbabe8f01ac6e5fa2cd91536eb8b))
* **FAFF-379:** make the L4 lights-out floor:worktree_isolation a real check ([#280](https://github.com/shftwst/faff/issues/280)) ([2bcbfe9](https://github.com/shftwst/faff/commit/2bcbfe924f149243905f243761dee04922ed7335))
* **FAFF-382:** single-source the worktree-root resolver + make the checked isolation root bind ([#289](https://github.com/shftwst/faff/issues/289)) ([7cf1cc5](https://github.com/shftwst/faff/commit/7cf1cc5daad4652ab08b485f099e52f2e6c8027c))
* **FAFF-398:** fail-closed on mandatory review-chain exhaustion ([#284](https://github.com/shftwst/faff/issues/284)) ([ca03cb9](https://github.com/shftwst/faff/commit/ca03cb929e88990cb383f86124785e051ee101f7))
* **FAFF-401:** derive mandatory review from the run ledger, not a prose flag hop ([#308](https://github.com/shftwst/faff/issues/308)) ([aa22c93](https://github.com/shftwst/faff/commit/aa22c932ecd8f7537186d1e6f2cd1eb97a9e1e5c))
* **FAFF-402:** build-complete checkpoint + push-at-build-complete resumability ([#287](https://github.com/shftwst/faff/issues/287)) ([dc2d402](https://github.com/shftwst/faff/commit/dc2d40225f5b8b8a66e10c884828fcf712457036))
* **FAFF-407:** token-usage breakdown spike — analysis + report ([#290](https://github.com/shftwst/faff/issues/290)) ([1f2414c](https://github.com/shftwst/faff/commit/1f2414cd8543d69af5b899ebcade5195503369f2))
* **FAFF-408:** add opt-in --tokens flag to events append for per-phase token attribution ([#291](https://github.com/shftwst/faff/issues/291)) ([bd2e309](https://github.com/shftwst/faff/commit/bd2e3097f85483be57c49b695568e1b1e6464bd4))
* **FAFF-409:** measure per-tool MCP cache-amplification via reconciling cache_read attribution ([#292](https://github.com/shftwst/faff/issues/292)) ([d055a56](https://github.com/shftwst/faff/commit/d055a56d5ea2d7e400a8c7da046ca1c453191a8d))
* **FAFF-410:** faff economics --by class|model|mcp|day breakdown ([#293](https://github.com/shftwst/faff/issues/293)) ([10748a0](https://github.com/shftwst/faff/commit/10748a08be97f15a1a81637020b1ade420b44ff4))
* **FAFF-411:** build-model downgrade calibration spike — Phase 1 retrospective predictor ([#299](https://github.com/shftwst/faff/issues/299)) ([5995146](https://github.com/shftwst/faff/commit/5995146e0ab218b1e5114cca422dbc78498d0aab))
* **FAFF-415:** record reasoning-effort per dispatch, surface via economics --by effort ([#296](https://github.com/shftwst/faff/issues/296)) ([3bc020c](https://github.com/shftwst/faff/commit/3bc020c008f99c1bd42f6d173206c307d3c18515))
* **FAFF-416:** per-slot {model, effort} routing — the effort lever ([#297](https://github.com/shftwst/faff/issues/297)) ([9bf87c1](https://github.com/shftwst/faff/commit/9bf87c135702b11e9f2d19d0621c630c2d7d38aa))
* **FAFF-418:** quality/outcome telemetry — faff quality + issue-outcome gate/rework tags ([#298](https://github.com/shftwst/faff/issues/298)) ([48db49e](https://github.com/shftwst/faff/commit/48db49e72b052f24d874a57af5ba25fa78715374))
* **FAFF-424:** derive merge-gate level from the run ledger; refuse a contradicting --level ([#300](https://github.com/shftwst/faff/issues/300)) ([dad4ea9](https://github.com/shftwst/faff/commit/dad4ea9d04091a740cd642ab968f83904c962c7a))
* **FAFF-434:** hooks-ensure owns a PreToolUse fence on raw gh pr merge ([#307](https://github.com/shftwst/faff/issues/307)) ([fd91a30](https://github.com/shftwst/faff/commit/fd91a308844ddb23590ba1f838c9cd2867d44dc5))


### Bug Fixes

* **FAFF-337:** pin the canonical beep-boop run-id format everywhere ([#306](https://github.com/shftwst/faff/issues/306)) ([0a3d0f5](https://github.com/shftwst/faff/commit/0a3d0f5d7540778ecc67280dbf8e550239cd5d0c))
* **FAFF-364:** reject a malformed budget.until / --until at resolution and the lights-out preflight ([#304](https://github.com/shftwst/faff/issues/304)) ([8ea221c](https://github.com/shftwst/faff/commit/8ea221cf4ace682adfc3c16d861d351e75965796))
* **FAFF-369:** correct merge-gate CI classification on Actions-only repos (+ FAFF-366) ([#272](https://github.com/shftwst/faff/issues/272)) ([ce85976](https://github.com/shftwst/faff/commit/ce85976d922cf74b5832a44166dab89e25c1e157))
* **FAFF-375:** harden merge-gate flag surface — drop --admin, fence --human-override/--allow-no-ci on a real TTY ([#285](https://github.com/shftwst/faff/issues/285)) ([955d5b2](https://github.com/shftwst/faff/commit/955d5b26f8b0b0b6701931135bfccb54ae2802df))
* **FAFF-377:** close the unbacked-recipe L4 dial-coherence bypass ([#303](https://github.com/shftwst/faff/issues/303)) ([6371aa2](https://github.com/shftwst/faff/commit/6371aa2315530ba8b5febd0bc9e0f4bd5e3f9bd6))
* **FAFF-378:** gate the L4 appetite pin on run liveness (runIsHeld) ([#279](https://github.com/shftwst/faff/issues/279)) ([cadb4a8](https://github.com/shftwst/faff/commit/cadb4a88987bcebb17402d2763bff1f2db132723))
* **FAFF-420:** bind readHoldout to the run-dir and freshness-check it ([#301](https://github.com/shftwst/faff/issues/301)) ([d3c16c9](https://github.com/shftwst/faff/commit/d3c16c91d8c7c5058f643ba65b0f11e6ec85111e))
* **FAFF-425:** governance CLIs fail closed on their own read faults ([#305](https://github.com/shftwst/faff/issues/305)) ([036b05a](https://github.com/shftwst/faff/commit/036b05aa73bb7fea24546efb5dd0db361f87291c))
* **FAFF-439:** pin a turn-safe build-dispatch posture across the concurrency executors ([#310](https://github.com/shftwst/faff/issues/310)) ([eadd68a](https://github.com/shftwst/faff/commit/eadd68ad454a07227708f8e6fd9e33d5ffd57b66))
* **FAFF-442:** worktree-safe parity harness — materialise the baseline via git archive ([#311](https://github.com/shftwst/faff/issues/311)) ([c95329a](https://github.com/shftwst/faff/commit/c95329aedec205883e618be617ed4b3132f458f0))

## [0.8.0](https://github.com/shftwst/faff/compare/faff--v0.7.0...faff--v0.8.0) (2026-07-04)


### Features

* **FAFF-106:** faff effects — escaped-side-effect detection via a declared-effects ledger ([#236](https://github.com/shftwst/faff/issues/236)) ([2070681](https://github.com/shftwst/faff/commit/2070681af1ce99461006754fd0812e1faf36a78e))
* **FAFF-240:** roadmap eval kind — faff-map roadmap-synthesis coverage ([#249](https://github.com/shftwst/faff/issues/249)) ([1547e9f](https://github.com/shftwst/faff/commit/1547e9f63432b4752d91083fcabd0bd34b176e14))
* **FAFF-241:** specqual eval kind — generated lite-nlspec body-quality coverage ([#246](https://github.com/shftwst/faff/issues/246)) ([dadf126](https://github.com/shftwst/faff/commit/dadf126a4ace885d984f5e08dc9f099814319857))
* **FAFF-244:** declare faffter-dark-authoring-adaptors judgement_seam: none ([#251](https://github.com/shftwst/faff/issues/251)) ([1a940b6](https://github.com/shftwst/faff/commit/1a940b6acecaf5362002ad60daef703b1104c52a))
* **FAFF-271:** command-replay seed strategy for the env compose redis datastore ([#243](https://github.com/shftwst/faff/issues/243)) ([4f22a82](https://github.com/shftwst/faff/commit/4f22a825f8e58fe5e494fd733374d1e328e43dc2))
* **FAFF-272:** mongoimport seed strategy for the env compose mongo datastore ([#242](https://github.com/shftwst/faff/issues/242)) ([25e910b](https://github.com/shftwst/faff/commit/25e910bbc375ddd9b884b4ec50537d1346e1838f))
* **FAFF-273:** S3-compatible object store (MinIO) env provisioning + object-upload seed ([#245](https://github.com/shftwst/faff/issues/245)) ([2e8e0ef](https://github.com/shftwst/faff/commit/2e8e0ef7e23ceade56b8fea1478bd57ca4c2a75c))
* **FAFF-278:** Sentry-2 corrective authority — ADR-0039 GO-narrow subtractive stop-and-redispatch ([4721e1f](https://github.com/shftwst/faff/commit/4721e1f97a827d47bf51e79a37507e63d5831251))
* **FAFF-282:** spec-verdict eval kind — spec-review verdict admission-gate coverage ([#248](https://github.com/shftwst/faff/issues/248)) ([50e0f32](https://github.com/shftwst/faff/commit/50e0f329c914e69a7f9c533e683a1947fd31666b))
* **FAFF-283:** adversarial-dimension eval coverage — refutation-spec + refutation-code grader KINDs ([#252](https://github.com/shftwst/faff/issues/252)) ([7ffae5c](https://github.com/shftwst/faff/commit/7ffae5c1c981ac96d62dd145302378dd49bf9d67))
* **FAFF-284:** holdout evaluator eval coverage (holdout grader KIND) ([#247](https://github.com/shftwst/faff/issues/247)) ([596e00d](https://github.com/shftwst/faff/commit/596e00d3acb261ce16d0f41c85a874818108fd03))
* **FAFF-285:** architecture-proposal eval coverage (faffter-noon-architecture) ([#244](https://github.com/shftwst/faff/issues/244)) ([91f65ba](https://github.com/shftwst/faff/commit/91f65ba9fdb7858efad9c9101d6f2219f2e62de6))
* **FAFF-286:** adr-gloss eval KIND + env-compose declared-deterministic ([#250](https://github.com/shftwst/faff/issues/250)) ([52e38c4](https://github.com/shftwst/faff/commit/52e38c469623fa681df52faf3861da7bc7a98a8f))
* **FAFF-297:** lights-out adversarial review — escalate Phase-2 critical to needs-human ([#260](https://github.com/shftwst/faff/issues/260)) ([ab829b7](https://github.com/shftwst/faff/commit/ab829b744aff989ff6f1e1415ebc1f590ed08521))
* **FAFF-298:** L4 dial-coherence preflight — refuse reckless unattended slot+gates combinations ([#238](https://github.com/shftwst/faff/issues/238)) ([f6c3284](https://github.com/shftwst/faff/commit/f6c3284d5bcc4753a828f46fdee5742bcafb2dfa))
* **FAFF-304:** admissible warns when prose DONE items will become evaluator punts ([#233](https://github.com/shftwst/faff/issues/233)) ([472a626](https://github.com/shftwst/faff/commit/472a626c78ee180289186cc08301129e958edf7d))
* **FAFF-308:** make appetite level-scoped — L4 forces full via a single resolution seam ([#239](https://github.com/shftwst/faff/issues/239)) ([068936e](https://github.com/shftwst/faff/commit/068936eb62f626df9fe57c0381321d601c502b58))
* **FAFF-309:** wire the code-blind holdout step into the L4 delivery path + flip guardrail to enforced ([#237](https://github.com/shftwst/faff/issues/237)) ([7d2110a](https://github.com/shftwst/faff/commit/7d2110aebc81292ea4ea1c9e190101d2c45e772f))
* **FAFF-311:** wire the code-blind holdout at the per-issue graft gate (4th L4 merge-floor condition) ([#257](https://github.com/shftwst/faff/issues/257)) ([31c3219](https://github.com/shftwst/faff/commit/31c3219b2503f1942ffb8c051e250703bbc3a4de))
* **FAFF-315:** per-lane model selection — models: config surface + dispatch wiring ([#258](https://github.com/shftwst/faff/issues/258)) ([1161f81](https://github.com/shftwst/faff/commit/1161f81e233c9fe9f3878e04374e20467e02c38f))


### Bug Fixes

* **FAFF-303:** reconcile env app tier against repo compose + resolve build context ([#229](https://github.com/shftwst/faff/issues/229)) ([e03bd8c](https://github.com/shftwst/faff/commit/e03bd8c20550583059f2438032b63fbd09c878fd))
* **FAFF-303:** reconcile env datastore auth-env + order app behind it ([#235](https://github.com/shftwst/faff/issues/235)) ([ab25088](https://github.com/shftwst/faff/commit/ab2508823561754513d8b68da1c4952cf9f68fc6))
* **FAFF-305:** lights-out banner distinguishes reachable from enforced guardrails ([#231](https://github.com/shftwst/faff/issues/231)) ([55a2942](https://github.com/shftwst/faff/commit/55a2942b9a91d021d89455d64411cab13ec21236))
* **FAFF-306:** bound the scenarios section so dod classify and admissible cannot over-capture past a shallower DONE heading ([#232](https://github.com/shftwst/faff/issues/232)) ([c15421b](https://github.com/shftwst/faff/commit/c15421b9a2a8afd915acb4a24883438c5b4c56ab))
* **FAFF-315:** gitignore .env / .env.* (secret-leak root-cause fix) ([#259](https://github.com/shftwst/faff/issues/259)) ([b5c673d](https://github.com/shftwst/faff/commit/b5c673d29d75a9c37339409b8afe0f353ef5913f))

## [0.7.0](https://github.com/shftwst/faff/compare/faff--v0.6.0...faff--v0.7.0) (2026-06-30)


### Features

* **FAFF-225:** faff lights-out — the L4 lights-out entry point / runner ([#223](https://github.com/shftwst/faff/issues/223)) ([a740408](https://github.com/shftwst/faff/commit/a7404080d9a238ef7f9d10cf0164b73c7d3ce5c3))
* **FAFF-270:** live compose provisioning — env actually stands up, tested ([#207](https://github.com/shftwst/faff/issues/207)) ([94c3b51](https://github.com/shftwst/faff/commit/94c3b515d117b0165c959d991b187ee86c79d1cb))
* **FAFF-277:** wire holdout verdicts into the PRD-coverage gate — faff holdout verdicts → faff prdr coverage --dod-verdicts ([#213](https://github.com/shftwst/faff/issues/213)) ([db53ef6](https://github.com/shftwst/faff/commit/db53ef643d864465b59877112f8774388dea0e2e))
* **FAFF-280:** judgement-seam declaration + shared seam→KIND registry ([#212](https://github.com/shftwst/faff/issues/212)) ([785adac](https://github.com/shftwst/faff/commit/785adac387c99204214ea193b2e73c3cbdde50f4))
* **FAFF-281:** lintable eval-coverage gate in validate-adapters + DoD/authoring rules ([#224](https://github.com/shftwst/faff/issues/224)) ([19d5257](https://github.com/shftwst/faff/commit/19d5257926cfd10b03e7eb3b8d6ae8ff2f554f0b))
* **FAFF-289:** faff audit &lt;run-id&gt; read-only run-reconstruction forensics view ([#215](https://github.com/shftwst/faff/issues/215)) ([ea65f4e](https://github.com/shftwst/faff/commit/ea65f4e9bd922fa41b56cdd6cdaa1ee2dcaa475c))
* **FAFF-290:** re-ground-before-gate freshness contract across gating chokepoints ([#216](https://github.com/shftwst/faff/issues/216)) ([7a727da](https://github.com/shftwst/faff/commit/7a727da4ee20d3e86f7781e579f353c02e4fd560))
* **FAFF-291:** topology-write-authority dial in the gateway + ADR 0035 ([#218](https://github.com/shftwst/faff/issues/218)) ([8088be3](https://github.com/shftwst/faff/commit/8088be39a73b9feca1b702466259f0ba3cef2ff9))
* **FAFF-292:** agile lens re-homes gating chains by structural reparent, not view-only ([#219](https://github.com/shftwst/faff/issues/219)) ([0e69418](https://github.com/shftwst/faff/commit/0e694189fb7c1a7008c29fbf5d7271909328ee73))
* **FAFF-293:** agile-lens default landing for new work = project-less Backlog ([#220](https://github.com/shftwst/faff/issues/220)) ([6b1956d](https://github.com/shftwst/faff/commit/6b1956db3a56393e59391077ba65b11b87118ede))
* **FAFF-294:** split agile-lens scope rule into lost vs rehomed scope ([#221](https://github.com/shftwst/faff/issues/221)) ([1d90dd5](https://github.com/shftwst/faff/commit/1d90dd57cc420a94e0d5b7ea168b561ce73ebc7a))
* **FAFF-295:** agile lens diagnoses + converts thematic projects to outcome-led ([#222](https://github.com/shftwst/faff/issues/222)) ([198195f](https://github.com/shftwst/faff/commit/198195faf82c027b59b6e74fc00b78234a02ca03))
* **FAFF-296:** rename default methodology lens → thematic; reserve structural for tracker topology ([#217](https://github.com/shftwst/faff/issues/217)) ([8982ed6](https://github.com/shftwst/faff/commit/8982ed6eaa901a9098f9c8adcb3c5787235cac8e))
* **FAFF-34:** evaluator-lane holdout harness (v1a) — holdout-verdict contract + evaluator slot ([#209](https://github.com/shftwst/faff/issues/209)) ([e817d33](https://github.com/shftwst/faff/commit/e817d330ff0e499fcdb3e7b08fa14d55bfac129d))
* **FAFF-49:** faff sentry — live-run derailment detection + hard kill-switch ([#214](https://github.com/shftwst/faff/issues/214)) ([b674f6d](https://github.com/shftwst/faff/commit/b674f6d9848541d849d14830bd9cded8fc26d54c))


### Bug Fixes

* **FAFF-250:** session-scope + liveness gate for the prepcheck Stop hook ([#211](https://github.com/shftwst/faff/issues/211)) ([efe6148](https://github.com/shftwst/faff/commit/efe6148579e13cf16bb1afcabc25c5ad3c000129))
* **FAFF-299:** faff doctor flags a dangling skill symlink as unhealthy ([#225](https://github.com/shftwst/faff/issues/225)) ([396f3da](https://github.com/shftwst/faff/commit/396f3da3b5d02240352defff59c21584644becf0))
* **FAFF-300:** recognise numbered scenario headings in faff admissible ([#226](https://github.com/shftwst/faff/issues/226)) ([e2c1140](https://github.com/shftwst/faff/commit/e2c11407ae795af20fd214fb15385040e93c37ea))
* **FAFF-301:** harden the AC5 sentry test against a time-of-day flake ([#227](https://github.com/shftwst/faff/issues/227)) ([3804a08](https://github.com/shftwst/faff/commit/3804a08149b4e83f56b2ea2f5c5510842fbc1a60))
* **FAFF-302:** harden budget.test.mjs against a time-of-day flake via a hermetic clock seam ([#228](https://github.com/shftwst/faff/issues/228)) ([a315844](https://github.com/shftwst/faff/commit/a315844d71ccce208e55f6240d4e232c7cc3a97d))

## [0.6.0](https://github.com/shftwst/faff/compare/faff--v0.5.0...faff--v0.6.0) (2026-06-28)


### Features

* **FAFF-11:** cost-ordered engineering-quality gate ladder before review/CI ([#156](https://github.com/shftwst/faff/issues/156)) ([1f1e9e9](https://github.com/shftwst/faff/commit/1f1e9e98142ebe3b5c1255fca3b286c9afd68f36))
* **FAFF-125:** mechanical pre-worktree eligibility gate in autonomous graft ([#154](https://github.com/shftwst/faff/issues/154)) ([65bb11d](https://github.com/shftwst/faff/commit/65bb11df1bcb4d0ca2d2b9d508640e00f723d9c7))
* **FAFF-201:** enforce per-issue context isolation — subagent-per-build dispatch ([#166](https://github.com/shftwst/faff/issues/166)) ([3c632f8](https://github.com/shftwst/faff/commit/3c632f8af8ce16403265b526b7a3ebd906380965))
* **FAFF-212:** intake-provenance guard — graft-time precondition + intake-record/intakecheck CLI ([#155](https://github.com/shftwst/faff/issues/155)) ([99a98b2](https://github.com/shftwst/faff/commit/99a98b23f59775429ea47157615fd79123ef7601))
* **FAFF-215:** autonomous build-order dependency inference — producer→consumer conflict-analysis heuristic ([#151](https://github.com/shftwst/faff/issues/151)) ([b63eeb4](https://github.com/shftwst/faff/commit/b63eeb495b1fb9eadb10e3aaf417eca0c4269f63))
* **FAFF-218:** tracker-own eligibility labels — CLI refuses to write faff-automate/faff-automation-hold ([#157](https://github.com/shftwst/faff/issues/157)) ([42767ef](https://github.com/shftwst/faff/commit/42767efa7d32af9f35880fcb5afe4e22a578b776))
* **FAFF-219:** faff contain — subtree-of-mandate containment primitive ([#159](https://github.com/shftwst/faff/issues/159)) ([f4336aa](https://github.com/shftwst/faff/commit/f4336aa7cdacb52b3d2a601741d7b17f91c4bb5e))
* **FAFF-220:** provenance schema 1→2 — initiated audit field ([363ca8a](https://github.com/shftwst/faff/commit/363ca8a4469c949ad14df7f199ed224dfe725316))
* **FAFF-221:** wire containment at the autonomous filing chokepoints + outward-new-root surfacing ([#162](https://github.com/shftwst/faff/issues/162)) ([708ce5e](https://github.com/shftwst/faff/commit/708ce5e53076f2ace184e19dc9d6f683e44d1347))
* **FAFF-222:** generalize faff contain to container-level mandates (issue|project|initiative) ([7b86b3c](https://github.com/shftwst/faff/commit/7b86b3cba4ad730da86b75890e3ff683180dfd2a))
* **FAFF-223:** human-side intake provenance — eligibility-gesture basis + --interactive bypass ([#161](https://github.com/shftwst/faff/issues/161)) ([bf6a3fc](https://github.com/shftwst/faff/commit/bf6a3fcba24c1c324f4298a7786675db3029eb6a))
* **FAFF-224:** lights-out admissibility gate — faff admissible + call-site integrations ([#187](https://github.com/shftwst/faff/issues/187)) ([0167f1f](https://github.com/shftwst/faff/commit/0167f1f0dba35fde2d97670c63833c6164276f0d))
* **FAFF-231:** infra-profile repo-mining acquirer + public profile slot ([#189](https://github.com/shftwst/faff/issues/189)) ([720d0e7](https://github.com/shftwst/faff/commit/720d0e7eea7d9880fd3f77ffe21e63e70a231d15))
* **FAFF-232:** adversarial-review fallback chain of backends ([#172](https://github.com/shftwst/faff/issues/172)) ([bedc1e0](https://github.com/shftwst/faff/commit/bedc1e0390f9566aa03a9c9d9c3bb8e7f4b17464))
* **FAFF-234:** faff heartbeat primitive + boundary-tick wiring for long graft sub-steps ([#177](https://github.com/shftwst/faff/issues/177)) ([9c18bbd](https://github.com/shftwst/faff/commit/9c18bbd734d54571539611b3059ae7a5c5fe6e93))
* **FAFF-237:** CI guardrail — lint-cli-doc keeps docs/guide/cli.md in sync with the CLI subcommand set ([#176](https://github.com/shftwst/faff/issues/176)) ([de130d2](https://github.com/shftwst/faff/commit/de130d27542c02e3a09c8c9b3ce5de417d750041))
* **FAFF-238:** self-contained-prose guard (slice 1) — faff lint-refs + docs/guide relocation ([#174](https://github.com/shftwst/faff/issues/174)) ([397b6a0](https://github.com/shftwst/faff/commit/397b6a050ba57b3993e69e814f6c223b601c9bdd))
* **FAFF-245:** faff prdr — product-requirements decision-record mechanic ([#183](https://github.com/shftwst/faff/issues/183)) ([288fc2b](https://github.com/shftwst/faff/commit/288fc2beb0d24871f95ba77ba7d0272a2c607b9c))
* **FAFF-246:** agile lens re-homes a stream's gating chain into its order ([#190](https://github.com/shftwst/faff/issues/190)) ([e1f9e5c](https://github.com/shftwst/faff/commit/e1f9e5c5dfaf131a02f4f9314aa84b0104b8100c))
* **FAFF-248:** faff project-next predicate + faff-tidy state-coherence sweep ([#188](https://github.com/shftwst/faff/issues/188)) ([0ad0da0](https://github.com/shftwst/faff/commit/0ad0da0b9d30cb860f7cc803a3ed9c0a7f9c7696))
* **FAFF-251:** prdr-author methodology named output — L3 proposes, L4 self-defines ([#195](https://github.com/shftwst/faff/issues/195)) ([6656bc6](https://github.com/shftwst/faff/commit/6656bc60ad6f1709437faff944eaa54706ee3062))
* **FAFF-252:** faff prd CLI — product-axis PRD artifact + lifecycle ([#179](https://github.com/shftwst/faff/issues/179)) ([9444358](https://github.com/shftwst/faff/commit/9444358662829f79e408b27e8f37fba4d60c6beb))
* **FAFF-253:** prd-readiness contract — deterministic admissibility-verdict shape gate ([#184](https://github.com/shftwst/faff/issues/184)) ([16b5ba2](https://github.com/shftwst/faff/commit/16b5ba27444ff44d01297e063983348b1fd41436))
* **FAFF-254:** born-verifiable PRD stop-conditions form-check ([#186](https://github.com/shftwst/faff/issues/186)) ([7ac29c4](https://github.com/shftwst/faff/commit/7ac29c42a7f425b6467fd97b0c96a508b556e007))
* **FAFF-255:** two-gate bound — faff prdr admit + prdr-admission contract ([#192](https://github.com/shftwst/faff/issues/192)) ([4f246a6](https://github.com/shftwst/faff/commit/4f246a61fb58634b3a8a199e268c6ab8d30caa7a))
* **FAFF-256:** PRDR upper/YAGNI gate — two-phase arbitration + prdr-yagni contract ([#196](https://github.com/shftwst/faff/issues/196)) ([0306a3f](https://github.com/shftwst/faff/commit/0306a3ff33733de450da1e031cafd86a6d1d4aa9))
* **FAFF-257:** lower/coverage gate + prd-satisfied roll-up — the product-done predicate ([#197](https://github.com/shftwst/faff/issues/197)) ([b7d6a23](https://github.com/shftwst/faff/commit/b7d6a239c5e763cf744878432e5eaca4dc470dfa))
* **FAFF-262:** native YAML block-sequence arrays in the config parser ([#191](https://github.com/shftwst/faff/issues/191)) ([05d2e3c](https://github.com/shftwst/faff/commit/05d2e3c89947054862dd8375fb5329a1a22089d3))
* **FAFF-265:** spec-review-verdict contract + spec_review slot scaffold ([#198](https://github.com/shftwst/faff/issues/198)) ([e27dd90](https://github.com/shftwst/faff/commit/e27dd900a5851bf2e63858800632e640d88bfb71))
* **FAFF-266:** L1–L3 single-pass spec reviewer, wired prep→build-admission ([#200](https://github.com/shftwst/faff/issues/200)) ([6d7b205](https://github.com/shftwst/faff/commit/6d7b20521c36bbb97f6833a4611040508c46fb3c))
* **FAFF-267:** L4 adversarial per-lens spec refuters in the spec_review slot ([#201](https://github.com/shftwst/faff/issues/201)) ([5124e1b](https://github.com/shftwst/faff/commit/5124e1bc75a34be67a59e7e730a08b4b12961107))
* **FAFF-268:** change-surface lens selection for the spec_review cost-gate ([#202](https://github.com/shftwst/faff/issues/202)) ([12eb85a](https://github.com/shftwst/faff/commit/12eb85a38d7855aa0f6d162b60170d6d25df3caf))
* **FAFF-26:** infra-profile schema + faff profile CLI (slice 1 of 2) ([#167](https://github.com/shftwst/faff/issues/167)) ([9e13882](https://github.com/shftwst/faff/commit/9e13882f6efc31128242768b08092ef3f6da7771))
* **FAFF-27:** generative architecture & infra proposal — architecture-proposal contract + slot ([#205](https://github.com/shftwst/faff/issues/205)) ([c014be8](https://github.com/shftwst/faff/commit/c014be8b2aa4259be1f47063d08b270e76583161))
* **FAFF-30:** digital-twin & environment provisioning — env-handle contract + env slot (v1a) ([#206](https://github.com/shftwst/faff/issues/206)) ([b9e99bd](https://github.com/shftwst/faff/commit/b9e99bda9a8bb984452d5f71d5f543130cdf174b))
* **FAFF-31:** fixtures dataset-manifest schema + faff fixtures CLI (slice 1) ([#178](https://github.com/shftwst/faff/issues/178)) ([1c4d51d](https://github.com/shftwst/faff/commit/1c4d51d24b5fb39178b9ab56273638ef9c0a5058))
* **FAFF-35:** faff events CLI — structured run-event log substrate (slice 1) ([#181](https://github.com/shftwst/faff/issues/181)) ([e1f6b7e](https://github.com/shftwst/faff/commit/e1f6b7eefc79beb7e86c17ec7e231e1e1e6a53e0))
* **FAFF-36:** run cost / compute budgeting — BudgetEnvelope + faff budget check ([#165](https://github.com/shftwst/faff/issues/165)) ([17241e4](https://github.com/shftwst/faff/commit/17241e4edfd42f9774ac82775f93caac789b59c4))
* **FAFF-38:** faff run-done terminating-condition predicate + run-termination contract ([#199](https://github.com/shftwst/faff/issues/199)) ([1b5524c](https://github.com/shftwst/faff/commit/1b5524c36a56c1aaea4a8f63b06bb07e08e56bca))
* **FAFF-42:** faff container-check — assert the ADR-0010 blast-radius boundary ([#180](https://github.com/shftwst/faff/issues/180)) ([b9413a2](https://github.com/shftwst/faff/commit/b9413a2fdd64fb80acd0815ae20c9bc9cebe1572))
* **FAFF-87:** within-run convergence loop — drain execution-discovered scope same-run (L4) ([#204](https://github.com/shftwst/faff/issues/204)) ([3b0e6d8](https://github.com/shftwst/faff/commit/3b0e6d8e78b2bd6b5e6824ac7e4e3bba752305ed))


### Bug Fixes

* **FAFF-205:** session-scope runcheck Stop hook so a parallel beep-boop run can't false-block ([#153](https://github.com/shftwst/faff/issues/153)) ([4504b19](https://github.com/shftwst/faff/commit/4504b197442e27209f91fcd13bcbe8d30c5bb9a0))
* **FAFF-227:** bounded transient-transport retry in review-call.mjs, no unmapped exit 1 ([#163](https://github.com/shftwst/faff/issues/163)) ([1dc8ed8](https://github.com/shftwst/faff/commit/1dc8ed8702eaeeb5d899dab14a5f3fff90cc3ad8))
* **FAFF-228:** map HTTP 429 rate-limit to a documented exit (+ correct timeout-bound doc) ([#168](https://github.com/shftwst/faff/issues/168)) ([532ae14](https://github.com/shftwst/faff/commit/532ae14b7a9ea551df9f34c4c1575f8f658f76c5))
* **FAFF-229:** attribute child agent-*.jsonl by owning sessionId, not bare mtime ([#169](https://github.com/shftwst/faff/issues/169)) ([2659cbf](https://github.com/shftwst/faff/commit/2659cbfe79a5e1e442c5c3e7c29426f0182fa5f5))
* **FAFF-233,FAFF-235:** heartbeat-authoritative runcheck liveness + foreign sessions warn, never hard-block ([#171](https://github.com/shftwst/faff/issues/171)) ([a2b6271](https://github.com/shftwst/faff/commit/a2b62710599d1b512a4e0bb8282ff70e6f9ff6cf))
* **FAFF-247:** map sources cycle + cross-project blockers from always-fires backlog-diagnostics ([#182](https://github.com/shftwst/faff/issues/182)) ([f5421b5](https://github.com/shftwst/faff/commit/f5421b5a1e01c28da0c6860925bea3ece8dfb523))

## [0.5.0](https://github.com/shftwst/faff/compare/faff--v0.4.1...faff--v0.5.0) (2026-06-22)


### Features

* **FAFF-115:** lean the duplicated entry-preamble boilerplate (9 skills) ([#117](https://github.com/shftwst/faff/issues/117)) ([1205f8a](https://github.com/shftwst/faff/commit/1205f8af983754a33e95bd128d3f87fc8eff9480))
* **FAFF-116:** terseness + cruft pass over the orchestration skills ([#118](https://github.com/shftwst/faff/issues/118)) ([2f6169a](https://github.com/shftwst/faff/commit/2f6169a56a680e822ada3a0b2c38095c14025f78))
* **FAFF-117:** terseness + cruft pass over the slot skills ([#119](https://github.com/shftwst/faff/issues/119)) ([671187d](https://github.com/shftwst/faff/commit/671187dcc6547b97ca735b869231d076b9b86cd0))
* **FAFF-120:** skill-authoring charter + CLAUDE.md auto-load + lint rules ([#130](https://github.com/shftwst/faff/issues/130)) ([53a04ac](https://github.com/shftwst/faff/commit/53a04acba831f4feeb74c1b2022a984dc507c9fd))
* **FAFF-16:** faff adr CLI + ADR promotion (record-and-promote v1) ([#131](https://github.com/shftwst/faff/issues/131)) ([80c34fe](https://github.com/shftwst/faff/commit/80c34fec2530a486d57897ed5f6594f83c7dcf06))
* **FAFF-171:** prompt-token budget gate in CI (advisory ratchet) ([#114](https://github.com/shftwst/faff/issues/114)) ([149185a](https://github.com/shftwst/faff/commit/149185a90953d5c062ab4785dfb3f18c2d8f5640))
* **FAFF-172:** delegation-conformance lint in validate-adapters ([#116](https://github.com/shftwst/faff/issues/116)) ([538915f](https://github.com/shftwst/faff/commit/538915f3c79d6e0967a91c7883a6833bf2e28ef7))
* **FAFF-175:** Linear MCP call census from session transcripts ([#138](https://github.com/shftwst/faff/issues/138)) ([e8b9bec](https://github.com/shftwst/faff/commit/e8b9bec504175356f1530c1a2540bfcf9ef90b2e))
* **FAFF-178:** faff prepcheck — Stop-hook backstop for same-turn spec attach ([#128](https://github.com/shftwst/faff/issues/128)) ([8f6d9ae](https://github.com/shftwst/faff/commit/8f6d9aefdbc33c975110edc2c82038afa1b0cd13))
* **FAFF-179:** terseness + cruft pass over the gateway body ([#120](https://github.com/shftwst/faff/issues/120)) ([050ed13](https://github.com/shftwst/faff/commit/050ed1398ebb4bae69b7ce7959acdc8a1056c356))
* **FAFF-180:** proportionate judgement-eval gate with selectable drivers (smart/local/frontier) ([#127](https://github.com/shftwst/faff/issues/127)) ([a5d7578](https://github.com/shftwst/faff/commit/a5d7578678e3956140f52dc3483b70d69e0010fe))
* **FAFF-181:** migrate sub-skills to canonical gateway pointers; cut Legacy contract aliases ([#121](https://github.com/shftwst/faff/issues/121)) ([a6435cd](https://github.com/shftwst/faff/commit/a6435cd92e43ae07912dcc66bc0e94fc109c3225))
* **FAFF-182:** default-aware config get via a CLI DEFAULTS registry ([#124](https://github.com/shftwst/faff/issues/124)) ([c5c718c](https://github.com/shftwst/faff/commit/c5c718c180c8ba1b192a1b0e9f1d6eb9ac6cc5ea))
* **FAFF-183:** robust adversarial-review backend call (review-call.mjs) ([#122](https://github.com/shftwst/faff/issues/122)) ([513ac1b](https://github.com/shftwst/faff/commit/513ac1b1935aca8bec4c356cc645a142c920188b))
* **FAFF-184:** collapse-and-log review-comment policy for iterated reviews ([#135](https://github.com/shftwst/faff/issues/135)) ([a88fefd](https://github.com/shftwst/faff/commit/a88fefd4b8d3ac87be88e3f5fdb5110bb4d29ee7))
* **FAFF-185:** reconcile review timing — pre-PR review, tracker findings surface, PR opens at Step 9b ([#136](https://github.com/shftwst/faff/issues/136)) ([e83f15c](https://github.com/shftwst/faff/commit/e83f15c0ee28968a4809d5a7332b7f3662786a2e))
* **FAFF-187:** faff label add|remove — mechanical CLI op for control-label mutation ([#140](https://github.com/shftwst/faff/issues/140)) ([9874bc1](https://github.com/shftwst/faff/commit/9874bc16eb0bfb08f9f3740ef851d7e849dc1a45))
* **FAFF-190:** faff doctor install-health check ([#125](https://github.com/shftwst/faff/issues/125)) ([fc3ad81](https://github.com/shftwst/faff/commit/fc3ad81a88e18bb2d7880e241f2ae135b4f02c10))
* **FAFF-192:** faff hooks-ensure — deterministic, repeatable Stop-hook registration ([#129](https://github.com/shftwst/faff/issues/129)) ([3a2ee15](https://github.com/shftwst/faff/commit/3a2ee1528f73352e83a78e2a499ad0bf777f507b))
* **FAFF-193:** rendering adaptor lead-with-the-model + surface-the-concrete rules + gloss eval ([#139](https://github.com/shftwst/faff/issues/139)) ([e2371ba](https://github.com/shftwst/faff/commit/e2371ba823a202e1e081462987eea441c8780008))
* **FAFF-195:** nlspec Failure-modes section + load-bearing-model WHY principle ([#137](https://github.com/shftwst/faff/issues/137)) ([8fe338c](https://github.com/shftwst/faff/commit/8fe338cb4bc907a1341aec70663902cb0f2e4df0))
* **FAFF-196:** adr producer slot + faffter-noon-adr ([#132](https://github.com/shftwst/faff/issues/132)) ([aa41e3d](https://github.com/shftwst/faff/commit/aa41e3d29df57b9c566e03a4bd32ec4f8b99de8e))
* **FAFF-197:** faff adr supersede + supersession validation ([#133](https://github.com/shftwst/faff/issues/133)) ([b1565e7](https://github.com/shftwst/faff/commit/b1565e7644369594d18301bc75c2f27d539e454b))
* **FAFF-198:** ADR L3 — offer supersession when a new ADR contradicts a live one ([#147](https://github.com/shftwst/faff/issues/147)) ([39b35f4](https://github.com/shftwst/faff/commit/39b35f42081fadaeb52cd7e97b742f3e7dbef696))
* **FAFF-200:** install-health auto-heal — faff sync + doctor-at-entry + hooks-ensure normalization ([#134](https://github.com/shftwst/faff/issues/134)) ([b8d02e4](https://github.com/shftwst/faff/commit/b8d02e49b442f7bc4167cd5a3d772f7075f161fb))
* **FAFF-202:** comment-identity contract for collapse-and-log update-in-place ([#143](https://github.com/shftwst/faff/issues/143)) ([63e9f8a](https://github.com/shftwst/faff/commit/63e9f8a519f9eecf126824ba19e461b6d93eab57))
* **FAFF-203:** add explanatory-order eval kind (covers Edit A — lead-with-the-model) ([#145](https://github.com/shftwst/faff/issues/145)) ([91277bd](https://github.com/shftwst/faff/commit/91277bdcea27df4662437ed964042c602b2d458c))
* **FAFF-209:** OpenAI-compatible transport for adversarial review (NVIDIA/vLLM/OpenRouter) ([#148](https://github.com/shftwst/faff/issues/148)) ([17094e0](https://github.com/shftwst/faff/commit/17094e0c7fee2921f8ea64f3ce54381d3aa6c62c))
* **FAFF-213:** fail loud when adversarial-review host is the unconfigured localhost default ([#150](https://github.com/shftwst/faff/issues/150)) ([3ffb9d4](https://github.com/shftwst/faff/commit/3ffb9d49075b6594cb9c5775364392965a61fa5c))


### Bug Fixes

* **FAFF-126:** scoped faff worktree-prune — own-only, never repo-wide ([#142](https://github.com/shftwst/faff/issues/142)) ([89bb7f3](https://github.com/shftwst/faff/commit/89bb7f371609bf1fcab8325e8d6feb01177e5105))
* **FAFF-186:** copy .faffrc.yaml into graft worktrees ([#123](https://github.com/shftwst/faff/issues/123)) ([7b59dcc](https://github.com/shftwst/faff/commit/7b59dcca1ee2dabf2577191b3031bcc5fb334b9d))
* **FAFF-204:** faff sync resolves repo root for link-skills.sh via layered resolver ([#141](https://github.com/shftwst/faff/issues/141)) ([b7e46c7](https://github.com/shftwst/faff/commit/b7e46c7aa33fb255f5ce51718e673d5d42e1cb49))
* **FAFF-207:** harden review-findings comment-identity match to structured-match ([#146](https://github.com/shftwst/faff/issues/146)) ([ed2e68c](https://github.com/shftwst/faff/commit/ed2e68c4bc96ff0132299c1cf966a9ec8cb014dd))
* **FAFF-208:** config resolves via main worktree when a build worktree lacks .faffrc.yaml ([#149](https://github.com/shftwst/faff/issues/149)) ([ee68da5](https://github.com/shftwst/faff/commit/ee68da5ae739ee09ebef8928d3db00f935fb111e))

## [0.4.1](https://github.com/shftwst/faff/compare/faff--v0.4.0...faff--v0.4.1) (2026-06-18)


### Bug Fixes

* **FAFF-164:** install-mode-portable cross-skill delegation convention ([#110](https://github.com/shftwst/faff/issues/110)) ([b14b8e5](https://github.com/shftwst/faff/commit/b14b8e545b4ea13df4f84216b0db0f46cdc874bc))

## [0.4.0](https://github.com/shftwst/faff/compare/faff--v0.3.0...faff--v0.4.0) (2026-06-16)


### Features

* **FAFF-10:** BDD scenarios for main spec objectives (born-verifiable) ([#64](https://github.com/shftwst/faff/issues/64)) ([820aaa5](https://github.com/shftwst/faff/commit/820aaa59ce48b14f57eed0bfe2a5f27bba5e42d2))
* **FAFF-118:** response-side token discipline in skill output contracts ([#65](https://github.com/shftwst/faff/issues/65)) ([d07683a](https://github.com/shftwst/faff/commit/d07683adfc0620bbea17e502a95fb86a224b7f9c))
* **FAFF-124:** slim, refresh & re-frame the root README around L3 ([#63](https://github.com/shftwst/faff/issues/63)) ([00b4dbd](https://github.com/shftwst/faff/commit/00b4dbdbf912a6676ffd9e37a2e9f9554ffe271a))
* **FAFF-130:** judgement-eval harness + deterministic grader (measured run split to FAFF-131) ([#72](https://github.com/shftwst/faff/issues/72)) ([d7dc737](https://github.com/shftwst/faff/commit/d7dc7370aae22b598787de746f8f06db444b1312))
* **FAFF-132:** local-model (ollama) eval driver preset + --driver selector ([#73](https://github.com/shftwst/faff/issues/73)) ([14d20a2](https://github.com/shftwst/faff/commit/14d20a246f71dc158780c1b10823c7e76eb682c6))
* **FAFF-133:** load the repo plugin into the isolated eval run (--bare --plugin-dir) ([#74](https://github.com/shftwst/faff/issues/74)) ([41330b8](https://github.com/shftwst/faff/commit/41330b84b82161958d1c8f17875bd472ae4b1c02))
* **FAFF-134:** inline faff-tidy's real judgement rubric into the eval prompt ([#75](https://github.com/shftwst/faff/issues/75)) ([94749b1](https://github.com/shftwst/faff/commit/94749b1941384289b4b6df0378a484d050086936))
* **FAFF-135:** live driver for the skill-run harness (faithful judgement lane) ([#76](https://github.com/shftwst/faff/issues/76)) ([590a04e](https://github.com/shftwst/faff/commit/590a04ecd9d9f9606fd2beaff9e5223bdaf550bf))
* **FAFF-136:** direct ollama /api/chat model for the live driver (fast local lane) ([#77](https://github.com/shftwst/faff/issues/77)) ([28844b4](https://github.com/shftwst/faff/commit/28844b4a4bfd45623f774820d3032a3a4a04e236))
* **FAFF-137:** path-B graded-run enablers (think/options + envelope classify-fallback + format-adherence) ([#78](https://github.com/shftwst/faff/issues/78)) ([896af47](https://github.com/shftwst/faff/commit/896af47ae7544a0208063793c07d6835eedd888a))
* **FAFF-138:** frontier eval auth — forward OAuth creds + drop --bare ([#79](https://github.com/shftwst/faff/issues/79)) ([a19f03b](https://github.com/shftwst/faff/commit/a19f03bf6de1dc5f6f8b554e3aacf3ae4519ecac))
* **FAFF-144:** direct-ollama eval driver — run the orchestrator over /api/chat at local speed ([#83](https://github.com/shftwst/faff/issues/83)) ([c9cd21c](https://github.com/shftwst/faff/commit/c9cd21cd62dd06b14da54e249f8040a0f6cdab3f))
* **FAFF-146:** confidence + decision-marker judgement-eval kinds (+ reconciliation design) ([#89](https://github.com/shftwst/faff/issues/89)) ([68d57c7](https://github.com/shftwst/faff/commit/68d57c76978e103b588caf91142aa1abe6580200))
* **FAFF-147:** add splittable judgement-eval kind to eval/ ([#88](https://github.com/shftwst/faff/issues/88)) ([9325a55](https://github.com/shftwst/faff/commit/9325a551c73b50008301c97d4f1c5bc9fdcd386b))
* **FAFF-148:** verdict-revert eval kind — revert-test discrimination of described findings ([#90](https://github.com/shftwst/faff/issues/90)) ([0aec301](https://github.com/shftwst/faff/commit/0aec301a5cbe0215bdf1bb2aaa27a5d7a570e465))
* **FAFF-149:** routing eval kind — six-verdict assignment over an assembled fixture ([#91](https://github.com/shftwst/faff/issues/91)) ([d257147](https://github.com/shftwst/faff/commit/d257147f6d5d1584908aa2d686aff5458814ccf3))
* **FAFF-150:** modedetect judgement-eval kind (jot/intake mode detection) ([#93](https://github.com/shftwst/faff/issues/93)) ([d51c5f3](https://github.com/shftwst/faff/commit/d51c5f3e8389bb84b92199d05df493d5706b9b7d))
* **FAFF-152:** faff park-history seam + repeat-park scripted-driver test ([#94](https://github.com/shftwst/faff/issues/94)) ([2791efb](https://github.com/shftwst/faff/commit/2791efb61cd07f753e6527955be2946ee412df64))
* **FAFF-153:** chain-gap judgement-eval kind (full-pipeline prose-parsing half) ([#104](https://github.com/shftwst/faff/issues/104)) ([4fbb22b](https://github.com/shftwst/faff/commit/4fbb22bdb0ed1f61c85e8c68770c7d4f74003c2f))
* **FAFF-154:** reconciliation judgement-eval — ThreadFixture cases + live-driver runner + dry-smoke ([#95](https://github.com/shftwst/faff/issues/95)) ([219af7c](https://github.com/shftwst/faff/commit/219af7c72be26f260169d27f9ca4d2a5f96fb8e4))
* **FAFF-155:** verdict-build live-driver — whole-change review verdict over a real build ([#102](https://github.com/shftwst/faff/issues/102)) ([23d08e5](https://github.com/shftwst/faff/commit/23d08e52370426f9f915defbf64186b53b3fb181))
* **FAFF-157:** add confidence high/medium boundary-fuzz eval cases ([#98](https://github.com/shftwst/faff/issues/98)) ([092d3b8](https://github.com/shftwst/faff/commit/092d3b89d861c358b38e4b8d1b48b5daa215a8dc))
* **FAFF-158:** routing live-driver + shared makeLiveDriver seam ([#92](https://github.com/shftwst/faff/issues/92)) ([42cec38](https://github.com/shftwst/faff/commit/42cec380dcb4271e35713ae18e5c6946192ca92a))
* **FAFF-160:** routing live-driver frontier runner + measured baseline ([#100](https://github.com/shftwst/faff/issues/100)) ([1c4ec1a](https://github.com/shftwst/faff/commit/1c4ec1a1f46a7a533f020b4d5bbcc29e020389ee))
* **FAFF-161:** advisory rubric-coverage oracle — gradeShaping / gradeDecomposition ([#101](https://github.com/shftwst/faff/issues/101)) ([ff70701](https://github.com/shftwst/faff/commit/ff707015280a040cd28a8a03727bf3c129aa3bfc))
* **FAFF-162:** wire faff park-history seam into live repeat-park diagnostic ([#97](https://github.com/shftwst/faff/issues/97)) ([8e723e3](https://github.com/shftwst/faff/commit/8e723e323993b2e6d17d618693f2a8636c7c172c))
* **FAFF-163:** shared live-driver frontier runner + reconciliation adapter ([#99](https://github.com/shftwst/faff/issues/99)) ([b67bce0](https://github.com/shftwst/faff/commit/b67bce0dd72c3831a11155f7026602407ec5982c))
* **FAFF-19:** name 'Human curation is authoritative' gateway principle ([#66](https://github.com/shftwst/faff/issues/66)) ([f8944dc](https://github.com/shftwst/faff/commit/f8944dc6808af606b6dc78856211d1be5727f0c5))
* **FAFF-89:** mock-tracker fixture format + loader ([#60](https://github.com/shftwst/faff/issues/60)) ([41d2fd8](https://github.com/shftwst/faff/commit/41d2fd84acc7b1593861e3f2b1d6ed8ba8dd20da))
* **FAFF-90:** seeded-repo substrate — deterministic real git/.faff tree ([#62](https://github.com/shftwst/faff/issues/62)) ([25aeb74](https://github.com/shftwst/faff/commit/25aeb74439b6e0922bca91bb7264b3b261bd0d0e))
* **FAFF-93:** skill-run harness — drive a skill in test mode, capture decisions ([#67](https://github.com/shftwst/faff/issues/67)) ([9e51e32](https://github.com/shftwst/faff/commit/9e51e32f8b4c48dc553a4934b7a51c55d9937d3e))
* **FAFF-95:** decision-assertion matchers + refactor faff-tidy test onto them ([#69](https://github.com/shftwst/faff/issues/69)) ([be7a276](https://github.com/shftwst/faff/commit/be7a2762098695c720ac46a4067a66ae43ea5741))
* **FAFF-97:** rendering-adaptor routing assertion — skills route human-facing output through the rendering pass ([#70](https://github.com/shftwst/faff/issues/70)) ([dc3e300](https://github.com/shftwst/faff/commit/dc3e300f972807404d4fc981ce0b6e5fa81914e5))


### Bug Fixes

* **FAFF-139:** remove per-rep cfgDirs (+ forwarded credential copies) after each rep ([#85](https://github.com/shftwst/faff/issues/85)) ([48a4fcd](https://github.com/shftwst/faff/commit/48a4fcde2ef1f9386aae0d624585a6fef43aa955))
* **FAFF-140:** gloss/stale eval defects — synthesis-gloss injection + stale-001 oracle ([#80](https://github.com/shftwst/faff/issues/80)) ([770a2f4](https://github.com/shftwst/faff/commit/770a2f486612009360176cc170cd1968cf662abf))
* **FAFF-142:** soften the gloss oracle with synonym-set rubric entries ([#81](https://github.com/shftwst/faff/issues/81)) ([321adb7](https://github.com/shftwst/faff/commit/321adb7942dd7c12713782c4076410df4f17cce3))
* **FAFF-143:** re-author stale-002 as a genuine stale case (twin of FAFF-140) ([#82](https://github.com/shftwst/faff/issues/82)) ([2ffa32a](https://github.com/shftwst/faff/commit/2ffa32aa196f3626cc69d6992e797c0a3e0ec190))

## [0.3.0](https://github.com/shftwst/faff/compare/faff--v0.2.0...faff--v0.3.0) (2026-06-11)


### Features

* **FAFF-108:** review + ship producers emit their faff-contract block (Path A) ([#50](https://github.com/shftwst/faff/issues/50)) ([c358790](https://github.com/shftwst/faff/commit/c358790cc6667bfeb5c4dda0d7c9172f538f3537))
* **FAFF-109:** retire the faffidavit-* artifact adaptors (Option A) ([#53](https://github.com/shftwst/faff/issues/53)) ([b5f2dd9](https://github.com/shftwst/faff/commit/b5f2dd9e0c414f920f5baf32d4eb4cf17f47ce0d))
* **FAFF-113:** delegate all ordering/value/risk opinion to the methodology slot ([#58](https://github.com/shftwst/faff/issues/58)) ([2aa6a07](https://github.com/shftwst/faff/commit/2aa6a07accc6d2525c1303440d3d03471922aa34))
* **FAFF-121:** relocate plugin into ./plugin subtree so marketplace consumers get skills-only ([#59](https://github.com/shftwst/faff/issues/59)) ([0d503cf](https://github.com/shftwst/faff/commit/0d503cfedd2d204b7f2c57fddb9aedfd177f1e33))
* **FAFF-14:** type-appropriate issue templates — born-structured create boundary ([#44](https://github.com/shftwst/faff/issues/44)) ([330ac74](https://github.com/shftwst/faff/commit/330ac7400411fc762ea51e34a292c4f1fbb09c85))
* **FAFF-3:** distinguish no-ci-coverage from CI-green at the merge gate ([#46](https://github.com/shftwst/faff/issues/46)) ([bfb2c84](https://github.com/shftwst/faff/commit/bfb2c84476987f4ff13b82837ce6aeb28834e6de))
* **FAFF-4:** delivery-precondition pre-flight + graceful not-ready park ([#47](https://github.com/shftwst/faff/issues/47)) ([fc14217](https://github.com/shftwst/faff/commit/fc14217b854a392c33119a8779d7a024a1b998b8))
* **FAFF-60:** name the Tracker-as-the-lights-out-control-plane principle ([#51](https://github.com/shftwst/faff/issues/51)) ([2ea4faa](https://github.com/shftwst/faff/commit/2ea4faa44be9fecde6cc34ddf127d9876e03424a))
* **FAFF-82:** tracker-status issue claim + status-monotonicity guard ([#49](https://github.com/shftwst/faff/issues/49)) ([a6242aa](https://github.com/shftwst/faff/commit/a6242aa2aaccf276bdec9eb291ba59bd083721ed))
* **FAFF-88:** skill test architecture — node:test runner + CLI-seam reference fixture (ADR 0002) ([#54](https://github.com/shftwst/faff/issues/54)) ([faeb762](https://github.com/shftwst/faff/commit/faeb76281d9827e9ad80e9e2ecc37f7ab0d44a96))
* **FAFF-91:** CLI test runner — runCli helper + self-test ([#55](https://github.com/shftwst/faff/issues/55)) ([0a59ccf](https://github.com/shftwst/faff/commit/0a59ccf711001a66dd2b6072f78f65e47400b0c0))
* **FAFF-92:** cover config / next / state / validate-adapters ([#57](https://github.com/shftwst/faff/issues/57)) ([e3cf2dc](https://github.com/shftwst/faff/commit/e3cf2dcbfc79937336263af13d5b51599113ce6f))
* **FAFF-96:** contract-conformance golden tests (4 contracts, 8 cases) ([#56](https://github.com/shftwst/faff/issues/56)) ([60f6e23](https://github.com/shftwst/faff/commit/60f6e23da53d114fe1d208847c94eb20324ce2a4))
* **FAFF-99:** carve trusted-spec live-exercise AC out of the no-execute floor ([#48](https://github.com/shftwst/faff/issues/48)) ([cd2cc7f](https://github.com/shftwst/faff/commit/cd2cc7fd7e6e29788d5f7fb3818f721a804fa776))


### Bug Fixes

* **FAFF-110:** live-thread reconciliation at the autonomous verdict gate ([#52](https://github.com/shftwst/faff/issues/52)) ([ee0aa74](https://github.com/shftwst/faff/commit/ee0aa745ff10e02aab99edc80614fb6cf0bb8613))

## [0.2.0](https://github.com/shftwst/faff/compare/faff--v0.1.0...faff--v0.2.0) (2026-06-10)


### Features

* **FAFF-83:** faff next --if-eligible advisory mode ([#39](https://github.com/shftwst/faff/issues/39)) ([849676e](https://github.com/shftwst/faff/commit/849676e8adc2a9ecfa22c5e5950347cae8ab7259))
* **FAFF-84:** bless-set methodology named-output ([#41](https://github.com/shftwst/faff/issues/41)) ([1cb9d10](https://github.com/shftwst/faff/commit/1cb9d10eb3d162413a5f27d7b45616f011ee1769))
* **FAFF-85:** render bless-set proposals (read-only) ([#42](https://github.com/shftwst/faff/issues/42)) ([9b3358e](https://github.com/shftwst/faff/commit/9b3358e95eaec5c9590f0d188efee1c1590be9c5))
* **FAFF-86:** interactive faff-tidy batch-bless ([#43](https://github.com/shftwst/faff/issues/43)) ([e89375e](https://github.com/shftwst/faff/commit/e89375ec53188a03868b697a7413c44affea0540))

## 0.1.0 (2026-06-10)


### ⚠ BREAKING CHANGES

* **FAFF-61:** automation eligibility now defaults to opt-in (automation_default: opt-in). A ticket is no longer auto-specced/promoted/built unless it carries the new faff-automate label; an unlabelled ticket is left alone (fail-safe). To restore the previous opt-out behaviour, set automation_default: opt-out in .faffrc. faff-automation-hold still hard-excludes.

### Features

* add link-skills.sh for global skill discovery ([0676c06](https://github.com/shftwst/faff/commit/0676c06845bf5126a80ce54fe1ff76613f9c4201))
* **FAFF-44:** spec provenance stamp — adaptor-defined, prep-populated ([#27](https://github.com/shftwst/faff/issues/27)) ([d3f6c1e](https://github.com/shftwst/faff/commit/d3f6c1e6155895b3d08be1d15317e2d8a6157254))
* **FAFF-54:** validate-adapters guards faff-* commands reference the rendering pass ([#22](https://github.com/shftwst/faff/issues/22)) ([d946fc2](https://github.com/shftwst/faff/commit/d946fc22ceeca73a397a11513e7774a2ba6a1b48))
* **FAFF-5:** faff config init — deterministic .faffrc.yaml writer (CLI subcommand) ([#24](https://github.com/shftwst/faff/issues/24)) ([2af8d2b](https://github.com/shftwst/faff/commit/2af8d2bd535acc50f49d01d2eff22e0e33f15c1f))
* **FAFF-61:** invert automation eligibility to fail-safe opt-in (faff-automate) ([#36](https://github.com/shftwst/faff/issues/36)) ([a26ce54](https://github.com/shftwst/faff/commit/a26ce5421e8a798c5d3c8c593b529a9d8f0d0037))
* **FAFF-64:** wire faff skills to consult faff next for sequencing ([#19](https://github.com/shftwst/faff/issues/19)) ([9a40962](https://github.com/shftwst/faff/commit/9a4096233bc10eda78df21c15234f7b3ee1382e3))
* **FAFF-65:** faff state — ledger-reading orchestration read-model (CLI) ([#25](https://github.com/shftwst/faff/issues/25)) ([a2c77ba](https://github.com/shftwst/faff/commit/a2c77ba975bc926468bda60cd72b6e5d89446786))
* **FAFF-67:** faff gitignore-ensure — idempotent gitignore of faff local artifacts ([#23](https://github.com/shftwst/faff/issues/23)) ([8e0dc09](https://github.com/shftwst/faff/commit/8e0dc09200cbf4e01dbcdf86051709c0e946b756))
* **FAFF-68:** untrusted-input no-execute floor — trusted command-source allowlist + gateway contract ([#26](https://github.com/shftwst/faff/issues/26)) ([8ba97f9](https://github.com/shftwst/faff/commit/8ba97f9f66a162971780b1350f82c307de2d3a4d))
* **FAFF-6:** faff-onboard first-run bootstrap skill + gateway no-config trigger ([#29](https://github.com/shftwst/faff/issues/29)) ([78ed819](https://github.com/shftwst/faff/commit/78ed819c0968d90aafb6df8c361f31ccd0bd7397))
* **FAFF-76:** contract-as-code foundations — ADR + reference schema + proof harness ([#28](https://github.com/shftwst/faff/issues/28)) ([80e746e](https://github.com/shftwst/faff/commit/80e746eb90c99af14fc1d22539e8416d20142c61))
* **FAFF-77:** spec-contract vertical slice — faff contract spec-readiness + thin faffidavit-spec + wiring-check ([#31](https://github.com/shftwst/faff/issues/31)) ([d726bc1](https://github.com/shftwst/faff/commit/d726bc13407faa084c1c7fd5d4d4a0b67a1cdf14))
* **FAFF-78:** review-verdict contract-as-code — thin faffidavit-review + wiring-check ([#32](https://github.com/shftwst/faff/issues/32)) ([4a20f11](https://github.com/shftwst/faff/commit/4a20f1170239a04bc41c8ad13b32a773918a03b5))
* **FAFF-79:** delivery-outcome contract-as-code — thin faffidavit-ship + wiring-check ([#33](https://github.com/shftwst/faff/issues/33)) ([bf20e49](https://github.com/shftwst/faff/commit/bf20e494e5897724eb173f5521bed6a0ab964955))
* **FAFF-7:** logging: full|essential knob — silence per-invocation narrative logs, hard floor preserved ([#30](https://github.com/shftwst/faff/issues/30)) ([675f47a](https://github.com/shftwst/faff/commit/675f47a42c9b004cbb61afdc3f7f906f49aa3c38))
* **FAFF-80:** automation-routing contract-as-code — thin faffidavit-routing (completes the 4-contract rollout) ([#34](https://github.com/shftwst/faff/issues/34)) ([4169269](https://github.com/shftwst/faff/commit/416926942caa0fd1058bec4a7fdd7e683eed3e02))
* **FAFF-81:** producer-emitted contract artifact — lights up the artifact-preferred path ([#35](https://github.com/shftwst/faff/issues/35)) ([1177989](https://github.com/shftwst/faff/commit/117798992fa298b97dd9a9e4f6ad5e0fa715d6cb))
* **FAFF-98:** jot interactor — promote/demote over faff-automate ([#37](https://github.com/shftwst/faff/issues/37)) ([dbb717b](https://github.com/shftwst/faff/commit/dbb717b3251a193efe65f445a61c7050a2e49c5c))
* **faff-beep-boop:** add --until and --max cost-budget flags ([07c669d](https://github.com/shftwst/faff/commit/07c669d6c853499d97e0e71d04667197bd5cc771))
* **faff-beep-boop:** add unattended orchestrator for the faff suite ([e825a15](https://github.com/shftwst/faff/commit/e825a158dd86d10e75610a1af5e60affe36fec2a))
* **faff-beep-boop:** add wave loop for mid-run chain unlocks ([2b06d0c](https://github.com/shftwst/faff/commit/2b06d0cefe836a5c34b0a190488e23f452a4011b))
* **faff-beep-boop:** apply delivery-lead methodology lens ([9f268af](https://github.com/shftwst/faff/commit/9f268af88c0ddfb8f1a18c904d661648ad84a8f8))
* **faff-beep-boop:** verdict-gated build queue + new summary sections ([0627654](https://github.com/shftwst/faff/commit/0627654ce38cbda5c3711f145532f20eb5c0f8c1))
* **faff-jot:** existing-ticket interactor (/faff-jot ISSUE-XX) — v1 freeze/thaw (FAFF-24) ([#4](https://github.com/shftwst/faff/issues/4)) ([6b81465](https://github.com/shftwst/faff/commit/6b814658e3560c6103eb82f75ca6af68e246bd65))
* **faff-prep:** add already-shipped scan + premise-superseded gate ([4e8fc7d](https://github.com/shftwst/faff/commit/4e8fc7d380d45651d55b27798b1dd6aa7c30e2c6))
* **faff-prep:** add build chain gate and autonomous respec paths ([b065891](https://github.com/shftwst/faff/commit/b06589143b2b2857985e1b7040ddd859537c2b23))
* **faff-prep:** apply delivery-lead methodology critique ([c70ae42](https://github.com/shftwst/faff/commit/c70ae42f5ed707d9f03bd7f3bfab58299d50a86a))
* **faff-tidy:** add structural diagnostics + calibration synthesis ([7e4c6b5](https://github.com/shftwst/faff/commit/7e4c6b58a65c04613b96e6c08c9852274fb5cd21))
* **faff-tidy:** add yes/no chaining gates and autonomous mode ([e5cdbb8](https://github.com/shftwst/faff/commit/e5cdbb80605e10ecf32d3ffab411a1b42694532b))
* **faff-tidy:** apply delivery-lead methodology lens ([f7f2816](https://github.com/shftwst/faff/commit/f7f2816b0b99b3bbe6da3a83e2e4675ddb2ad3f7))
* **faff-tidy:** forbid auto-creating methodology-recommended relations ([b371ac0](https://github.com/shftwst/faff/commit/b371ac0cf44edec0fd9f35f2d622c7e7601aa0a4))
* **faff-whereto:** add roadmap synthesis skill, mandate fresh tracker pulls in wtf+tidy ([bf2b72d](https://github.com/shftwst/faff/commit/bf2b72d540288b42c9c34b67cf0a6b8098c75556))
* **faff-whereto:** apply delivery-lead methodology lens ([c8caa6b](https://github.com/shftwst/faff/commit/c8caa6b3881efe0402c13a11b73968fffa2ba280))
* **faff-whereto:** consume synthesis contract + cross-ref tidy structural diagnostics ([b3f9f44](https://github.com/shftwst/faff/commit/b3f9f44015b745fb8f1560afddfb2c61a075a632))
* **faff-workit:** add AC verification, review phase, and merge gate ([1b410e6](https://github.com/shftwst/faff/commit/1b410e63a669c7f0c5968f69a11e7fec7365655d))
* **faff-workit:** add resolve-attempt step before autonomous park ([29cae22](https://github.com/shftwst/faff/commit/29cae2235ec108ccc838ff4d89467355ab145bca))
* **faff-workit:** add SKIP_NPM_PACKAGES_INSTALL escape hatch ([cc62360](https://github.com/shftwst/faff/commit/cc62360b3ae899ff19dff255eff8dad5c6fde6a0))
* **faff-wtf:** apply delivery-lead methodology (Delivery view + WIP) ([1cd27a3](https://github.com/shftwst/faff/commit/1cd27a37eab788636218c724c4ff62f5362cf2d4))
* **faff-wtf:** consume synthesis + verdicts + structural diagnostics + calibration ([74201ef](https://github.com/shftwst/faff/commit/74201ef1f2dea31fb291bd5d2617b9ae512f2aa9))
* **faff:** add /faff-noodle new-work intake and close L1 onboarding gaps ([debc24c](https://github.com/shftwst/faff/commit/debc24c7a21ac5b97d40971deb5e9995551b64e5))
* **faff:** add adversarial review and holdout test pipeline steps ([ff375b1](https://github.com/shftwst/faff/commit/ff375b190c4d3d67cd692a15a0f58e580e009661))
* **faff:** add appetite-for-destruction config knob ([64fcb1e](https://github.com/shftwst/faff/commit/64fcb1e2cf76538f2ad5b516f2be05d5f2a2f78b))
* **faff:** add automation-hold — keep tickets out of autonomous spec/build until human release ([98c63c4](https://github.com/shftwst/faff/commit/98c63c4d418ab8f5be99568d1773a65d5ffb2520))
* **faff:** add Automation-routing contract to gateway ([29b0189](https://github.com/shftwst/faff/commit/29b0189068e275909d79bc43f361703da783b897))
* **faff:** add chain-gap detection to structural diagnostics ([10304a6](https://github.com/shftwst/faff/commit/10304a60e21b1272e970c495c66360c8b214e3e2))
* **faff:** add Delivery-lead methodology contract to gateway ([14e6a8c](https://github.com/shftwst/faff/commit/14e6a8c2bc9182c366bcec1fe072fd2c1442b068))
* **faff:** add faffter-dark-* skills for dark factory workflow ([0caeb45](https://github.com/shftwst/faff/commit/0caeb45ee70fe98bc219c23890a562dcec929735))
* **faff:** add humanisation rule to synthesis contract ([7af9d95](https://github.com/shftwst/faff/commit/7af9d95b96689af6c42fa575df2e1f7cae86bf3c))
* **faff:** add opt-in runtime slot-conformance validation (validate_slots) ([045f1b7](https://github.com/shftwst/faff/commit/045f1b74d4aac5d74d29e72d7ae98280dd342bcc))
* **faff:** add shared rules, autonomous contract, and chaining pattern ([93b08b2](https://github.com/shftwst/faff/commit/93b08b23ffb76c834de1c985117f46b1b8503de3))
* **faff:** add Structural diagnostics contract to gateway ([de03091](https://github.com/shftwst/faff/commit/de03091513984f7f5a67eed575d016ce45128397))
* **faff:** add Synthesis contract to gateway ([0ccdba1](https://github.com/shftwst/faff/commit/0ccdba149b759cbf5eb6ba6d584dc4f59891ae1c))
* **faff:** add TUI-friendly tabular output convention ([0b3022c](https://github.com/shftwst/faff/commit/0b3022cb542c9709b3a6e9fdebb664724e655af5))
* **faff:** add validate-adapters conformance lint for shipped slot skills ([030d4a0](https://github.com/shftwst/faff/commit/030d4a005d9727694e7afa5de2eba0fff4db9f8c))
* **faff:** add Visualisation-over-prose contract to gateway ([ceedb95](https://github.com/shftwst/faff/commit/ceedb95e393488568061260b357587e04c1d3fe5))
* **faff:** adopt release-please for automated releases ([cd9f458](https://github.com/shftwst/faff/commit/cd9f45835ed6b135628801f9e54cf13ad9569017))
* **faff:** bake "a description is never a spec" into the spec gate ([d1ddea9](https://github.com/shftwst/faff/commit/d1ddea9df49f6221a7f81c96c764c7626939a4e7))
* **faff:** canonical control-label manifest + ensure-before-tag rule (FAFF-47) ([#9](https://github.com/shftwst/faff/issues/9)) ([71b7045](https://github.com/shftwst/faff/commit/71b704506883de290ebf18fece19057566686b47))
* **faff:** close L2 gaps — test-command discovery and medium-confidence visibility ([53da3e6](https://github.com/shftwst/faff/commit/53da3e677f0c1761807d5aeafcbae8b687912d26))
* **faff:** close L3 slot gaps — methodology contract + contract-binding mechanism ([18c19b5](https://github.com/shftwst/faff/commit/18c19b558cb727f309bfaab28addf724d9af5b14))
* **faff:** consolidate review slot and remove holdout from pipeline ([e38095f](https://github.com/shftwst/faff/commit/e38095f73ab1841130320cbbd1eda14114e57221))
* **faff:** define agent lanes (orchestrator, implementor, evaluator) ([dd0044b](https://github.com/shftwst/faff/commit/dd0044bc713ffc1b81bd37e422b5daade88b83ce))
* **faff:** document .faff/calibration/ + verdict cache layout ([aee4945](https://github.com/shftwst/faff/commit/aee4945835f19fe287b86ba19c50f2b3a1a95ecd))
* **faff:** execution-reporting — discovered work becomes backlog ([dd9eb16](https://github.com/shftwst/faff/commit/dd9eb16a2df1e5de8d4825cb9c8d972915657880))
* **faff:** extend Autonomous Mode Contract with resolve-attempt + calibration ([557ae0a](https://github.com/shftwst/faff/commit/557ae0aa4292bc31ebd6f0c1f95ce72e6d3ab18c))
* **faff:** extract default structural methodology into faffter-noon skill ([6b715d2](https://github.com/shftwst/faff/commit/6b715d2790940c90b4e8d5dc2dcfcea73991ae4f))
* **faff:** extract delivery-lead into pluggable methodology slot ([8d6f080](https://github.com/shftwst/faff/commit/8d6f0809ab49a4eafbfa8bf02f9f38834da05455))
* **faff:** extract review and spec-format into faffter-noon skills ([2dac8c7](https://github.com/shftwst/faff/commit/2dac8c7ec668700d4adee5d611b2014fd6c0f104))
* **faff:** faff next — deterministic legal-next-step transition function (FAFF-63) ([#17](https://github.com/shftwst/faff/issues/17)) ([006ea4b](https://github.com/shftwst/faff/commit/006ea4be5b6b1497ba3e4dbbc83d7ce225123ce3))
* **faff:** faff-plot — top-down planning closes the loop ([340ac8e](https://github.com/shftwst/faff/commit/340ac8ef2592bb2fc0b1707dfe88155b2d28af6b))
* **faff:** give the methodology critique a real home via issue-critique ([33d2dd3](https://github.com/shftwst/faff/commit/33d2dd365ee0ed10e5215f610363962e1521f11c))
* **faff:** hide internal slot skills from the / menu via user-invocable: false (FAFF-51) ([#7](https://github.com/shftwst/faff/issues/7)) ([99b037c](https://github.com/shftwst/faff/commit/99b037c37ffd8577f6f0e8c12e574835e55deeed))
* **faff:** make appetite suite-wide with full autonomy level ([d73b89f](https://github.com/shftwst/faff/commit/d73b89f67acd385acc2968dabc36d36410426c7d))
* **faff:** make graph-detection a required floor of backlog-diagnostics ([11381a2](https://github.com/shftwst/faff/commit/11381a22de90b84ac052483daf697087798d0443))
* **faff:** make spec docs path configurable with smart default ([4809111](https://github.com/shftwst/faff/commit/4809111c16578c93688ebeacc62221311aaa3255))
* **faff:** mechanical CLI-only config access — hard cutover + loud error + resolved echo (FAFF-50) ([#13](https://github.com/shftwst/faff/issues/13)) ([b930c9c](https://github.com/shftwst/faff/commit/b930c9c857f465cb464414f1c058fb7c97acaddc))
* **faff:** mechanically enforce beep-boop queue completeness ([409c379](https://github.com/shftwst/faff/commit/409c379422d2a0c48b3ac7a6491335e8f96e5adc))
* **faff:** move config to .faffrc with a resolver and example template ([6f1cf20](https://github.com/shftwst/faff/commit/6f1cf2095932a2421773b6979c02a2762a783955))
* **faff:** pre-flight validation for configured slot occupants + doc hygiene ([0773b31](https://github.com/shftwst/faff/commit/0773b31ae88d7a877ec22ab2306524ca560fead6))
* **faff:** promote build-pass execution to a swappable concurrency slot ([4d720c8](https://github.com/shftwst/faff/commit/4d720c8faa8c3cab0995037ed2b7d1572d5713be))
* **faff:** single-source worktree policy with a configurable home-dir root ([c767562](https://github.com/shftwst/faff/commit/c767562bab2a116009d0b452e71c9912871325dc))
* **faff:** surface value chains to unlock in faff-wtf ([accbc9b](https://github.com/shftwst/faff/commit/accbc9bba4e16f36e80b17189709abea6a0cae9f))
* **faff:** teach faffter-dark-authoring-adaptors about mechanism slots ([260b619](https://github.com/shftwst/faff/commit/260b61931f7c71dd35196f8c89d9fc53bfab6fb1))
* **faff:** widen Ignore cancelled rule to cover Duplicate state ([1d27547](https://github.com/shftwst/faff/commit/1d275470f9975b3e6d57480d7948f19280a1a5d5))
* initial release — for devs who hate project management but still need to ship ([e18a912](https://github.com/shftwst/faff/commit/e18a912500f5856da3bac97830fe4d0714b40840))


### Bug Fixes

* **faff-beep-boop:** spec-gate via shared discovery rule, not repo-only ([8270f06](https://github.com/shftwst/faff/commit/8270f06a843c2935e00cc6452d993773b7078be9))
* **faff-tidy:** correct structural-diagnostics category count to five ([cd19a61](https://github.com/shftwst/faff/commit/cd19a614263d0b63d73804f52211274f3e325bb7))
* **faff-tidy:** forbid narrowing scope to a prior skill's surfaced subset ([61499b1](https://github.com/shftwst/faff/commit/61499b13cff65fec3840addf9f57ae91024ef3ea))
* **faff-wtf:** use Bash ls instead of Glob to check .faff/runs/ ([dcebb6c](https://github.com/shftwst/faff/commit/dcebb6cb18963db1d80030191a032ebd78a29754))
* **faff:** clarify the methodology slot always runs in beep-boop ([947e6e3](https://github.com/shftwst/faff/commit/947e6e3eda8d295d920138d13213f9bed53c1383))
* **faff:** close L1–L3 audit gaps — frontmatter, example, README, drop --split ([3928d13](https://github.com/shftwst/faff/commit/3928d13d2f69822a542ab7d0cb371b146e1b5032))
* **faff:** close regressions surfaced by the L1–L4 gap re-assessment ([2841704](https://github.com/shftwst/faff/commit/284170439ad818c806c2e06fd145800725d5570a))
* **faff:** close the git-only spec handoff (prep → graft with no tracker) ([71f69f8](https://github.com/shftwst/faff/commit/71f69f8b1cbed242a51a77c17c8c03b61d6178b7))
* **faff:** correct stale form numbering reference in automation-routing display ([0936c40](https://github.com/shftwst/faff/commit/0936c40debd26378bf87234ae6766c005dbdc8b8))
* **faff:** distinguish flaky CI from real defects in workit ([15b039a](https://github.com/shftwst/faff/commit/15b039a7de7b1360100de6624b163686f2ede674))
* **faff:** gate chain-gap auto-create on appetite, not methodology ([c73be82](https://github.com/shftwst/faff/commit/c73be82d37806eaef3c99dcf8297acf7fac29467))
* **faff:** make the standalone gateway refer-back layout-relative ([0d32907](https://github.com/shftwst/faff/commit/0d329077c885e31943d2e50dd777fcf3fd3da8b3))
* **faff:** post-audit cleanups — appetite config locus, evaluator-lane honesty, slots-aren't-levels ([cd41c01](https://github.com/shftwst/faff/commit/cd41c01d9d8017c8a174e2bd6df6cd1ef06087a1))
* **faff:** resolve gateway refer-back path to the install location ([a24c4b3](https://github.com/shftwst/faff/commit/a24c4b330bc80a4ed46e9d2c14cf3fa38a4655f7))
* **faff:** resolve the bundled CLI robustly, not via the hardcoded dev path ([43e36ef](https://github.com/shftwst/faff/commit/43e36eff5f88f38aec0084c43b9eafb759f3c687))
* **faff:** resurface interactively parked work in faff-wtf ([dfd434e](https://github.com/shftwst/faff/commit/dfd434e8f0a70e27a255d426cbdd76ef0b606ab8))
* **faff:** tighten beep-boop conflict analysis ([1bcc6b4](https://github.com/shftwst/faff/commit/1bcc6b453d98a1cb347ec88b0db5098b52b2fc6b))
* **tidy:** require spec before promoting; suggest /faff-prep for spec-less issues ([62a5f19](https://github.com/shftwst/faff/commit/62a5f197fda94d4b4df6117c1c975602b4359bbd))
