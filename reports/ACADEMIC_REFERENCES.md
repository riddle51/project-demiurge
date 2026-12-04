# Project Demiurge — Academic References & Research Provenance

**Status:** Initial project-level reference ledger  
**Last reviewed:** 2026-12-04  
**Scope:** Research sources that inform, motivate, or provide comparison points for Project Demiurge. This is a bibliography and provenance ledger, not an implementation specification or an instruction file for agents.

## 1. Purpose

Project Demiurge is a research-oriented simulation project. Design choices should be traceable to prior work without implying that a cited paper proves a Demiurge-specific claim.

This document records each source's bibliographic identity and canonical URL, the concept relevant to Demiurge, what the project may adopt or adapt, what the source does not establish for Demiurge, and the current relationship between the source and project work.

A citation is not evidence that a feature has been implemented, reproduced, or experimentally validated. Each research report must separately state its own implementation and evidence status.

No AGENTS.md is created by this change. This ledger does not yet impose automated enforcement on every module.

## 2. Provenance vocabulary

Use one or more of these labels when recording a source-to-project relationship:

- **Background:** informs problem framing, but no specific mechanism is adopted.
- **Inspired by:** a concept motivates a design; the project implementation may be substantially different.
- **Adapted from:** a specific mechanism or representation is modified for Demiurge.
- **Implemented from:** the project intentionally implements a sufficiently specified method from the source. State deviations.
- **Compared against:** the source provides a baseline, benchmark, or conceptual comparison.
- **Evaluated:** an experiment tests a source-derived hypothesis in Demiurge. Record the experiment and result; do not infer equivalence to the source setting.

## 3. Module-level provenance record

When a module has a meaningful research dependency, add a concise module docstring or module README section using this shape:

~~~text
Research provenance:
- [REFERENCE_KEY] Relationship: Inspired by / Adapted from / Implemented from / Compared against.
  - Source idea: the specific concept used.
  - Demiurge adaptation: what this module changes or adds.
  - Not adopted: relevant parts deliberately not implemented.
  - Validation: untested / unit-tested / replay-tested / model-tested.
~~~

Guidance:

1. Cite the smallest relevant set of sources; do not add decorative citations to trivial helpers.
2. Name the actual concept absorbed, not just the paper title.
3. Distinguish the source's result from Demiurge's hypothesis.
4. Record implementation and validation separately. Passing unit tests does not establish a cognitive or social-science claim.
5. If a source is a mutable technical document, record the documentation URL and access/review date in the relevant report.
6. When a module's research basis changes, update both the module record and this ledger.
7. Keep citations out of Creature runtime prompts and Context unless a specific experiment intentionally studies source exposure.

## 4. Reference catalogue

### [OOMDP08] Object-oriented state representations

**Citation:** Carlos Diuk, Andre Cohen, and Michael L. Littman. “An Object-Oriented Representation for Efficient Reinforcement Learning.” Proceedings of the 25th International Conference on Machine Learning (ICML 2008), 2008, pp. 240–247.  
**Canonical URL:** https://doi.org/10.1145/1390156.1390187  
**Source type:** Peer-reviewed conference paper.

**Relevant idea:** Representing states in terms of objects, their properties, and interactions can support structured generalization in reinforcement-learning environments.

**Demiurge relevance:** A conceptual basis for separating entity kinds, entity types, instances, attributes, and interactions instead of treating the world as an undifferentiated state blob.

**Relationship / status:** Background and design reference. This does not mean Demiurge implements OO-MDP or its learning algorithm. The Kernel remains a deterministic world-state authority, not an OO-MDP learner.

### [TEXTWORLD18] Text-based interactive environments

**Citation:** Marc-Alexandre Côté et al. “TextWorld: A Learning Environment for Text-based Games.” arXiv:1806.11532, 2018.  
**Canonical URL:** https://arxiv.org/abs/1806.11532  
**Source type:** Research preprint / environment paper.

**Relevant idea:** A text-interactive environment can separate natural-language interaction from backend state tracking, game generation, and evaluation.

**Demiurge relevance:** A comparison point for the boundary between model-facing textual/action interfaces and authoritative simulation state.

**Relationship / status:** Background and comparison reference. Demiurge's social world, Demiurge adjudication mechanism, and Creature lifecycle are not inherited from TextWorld.

### [AI2THOR17] Object metadata and embodied interaction

**Citation:** Eric Kolve et al. “AI2-THOR: An Interactive 3D Environment for Visual AI.” arXiv:1712.05474, 2017.  
**Paper URL:** https://arxiv.org/abs/1712.05474  
**Implementation documentation:** https://ai2thor.allenai.org/ithor/documentation/environment-state/  
**Source type:** Research preprint and living technical documentation.

**Relevant idea:** The environment exposes object identity, object type, name, visibility, distance, position, and state properties as distinct metadata fields. The documented object ID is runtime-generated from object type and position.

**Demiurge relevance:** A practical comparison for separating stable object identity from type, display name, position, visibility, and affordance/state. This is especially relevant to Creature-specific observation and authorization.

**Relationship / status:** Adaptation reference, not an identifier scheme to copy. Demiurge should not make a moving entity's stable identity depend on its current position; visibility and permissions remain Kernel-controlled.

### [RDF11] Identifiers and referents

**Citation:** W3C. “RDF 1.1 Concepts and Abstract Syntax.” W3C Recommendation, 25 February 2014.  
**Canonical URL:** https://www.w3.org/TR/2014/REC-rdf11-concepts-20140225/  
**Relevant sections:** §1.2 “Resources and Statements”; §1.3 “The Referent of an IRI”.  
**Source type:** W3C Recommendation.

**Relevant idea:** An identifier denotes a resource (its referent); the identifier and the resource it denotes are distinct notions. The specification does not determine the referent of every arbitrary IRI.

**Demiurge relevance:** A conceptual reference for separating an entity's identifier from the entity itself and from the information a particular Creature is authorized to observe.

**Relationship / status:** Inspired by. Demiurge does not adopt RDF, IRIs, triples, or a knowledge-graph runtime. A Demiurge semantic reference is world-scoped and Kernel-resolved; it is not automatically a globally dereferenceable URI.

### [CLARK86] Collaborative reference in conversation

**Citation:** Herbert H. Clark and Deanna Wilkes-Gibbs. “Referring as a Collaborative Process.” Cognition, 22(1), 1986, pp. 1–39.  
**Canonical URL:** https://doi.org/10.1016/0010-0277(86)90010-7  
**Source type:** Peer-reviewed journal article.

**Relevant idea:** Speaker and addressee jointly establish reference, with repair, elaboration, and acceptance when needed; successful reference is not merely a speaker emitting a label.

**Demiurge relevance:** A foundation for distinguishing shared objective entity identity from each Creature's private knowledge, recognition, and mutual understanding of a reference.

**Relationship / status:** Background and experiment-design reference. It motivates tests of reference repair and shared understanding; it does not establish that an LLM agent will perform those behaviours.

### [GENAG23] Generative-agent memory and social behaviour

**Citation:** Joon Sung Park, Joseph C. O'Brien, Carrie Jun Cai, Meredith Ringel Morris, Percy Liang, and Michael S. Bernstein. “Generative Agents: Interactive Simulacra of Human Behavior.” Proceedings of the 36th Annual ACM Symposium on User Interface Software and Technology (UIST 2023), 2023.  
**Canonical URL:** https://doi.org/10.1145/3586183.3606763  
**Project page:** https://research.google/pubs/generative-agents-interactive-simulacra-of-human-behavior/  
**Source type:** Peer-reviewed conference paper.

**Relevant idea:** A generative-agent architecture records experiences in natural language, synthesizes higher-level reflections, and retrieves memories to support planning and social interaction.

**Demiurge relevance:** A comparison for Creature memory, Dream/compact, reflection, and social interaction.

**Relationship / status:** Background and comparison reference. Demiurge's Dream semantics, Kernel authority boundaries, and world-driven action loop are distinct; do not describe them as a reproduction of Generative Agents.

### [VOYAGER24] Lifelong skill acquisition and reusable procedures

**Citation:** Guanzhi Wang et al. “Voyager: An Open-Ended Embodied Agent with Large Language Models.” Transactions on Machine Learning Research, 2024.  
**Canonical URL:** https://arxiv.org/abs/2305.16291  
**Project / code page:** https://voyager.minedojo.org/  
**Source type:** Peer-reviewed journal publication; preprint and project page also available.

**Relevant idea:** An embodied LLM agent uses an expanding library of executable skills, an exploration curriculum, and iterative feedback/self-verification to acquire reusable behaviours.

**Demiurge relevance:** A comparison for distinguishing one-off action, learned procedural knowledge, and reusable skill. Particularly relevant to whether a Creature can retain and reuse a manufacturing procedure after successful invention or social instruction.

**Relationship / status:** Background and experiment-design reference. Demiurge should not automatically import Voyager's executable-code skill library; the initial question is whether a Creature can represent and reproduce a bounded recipe through ordinary Context and social channels.

### [CULTTRANS23] Measuring cultural transmission

**Citation:** Avishkar Bhoopchand et al. “Learning few-shot imitation as cultural transmission.” Nature Communications, 14, Article 7536, 2023.  
**Canonical URL:** https://doi.org/10.1038/s41467-023-42875-2  
**Source type:** Peer-reviewed journal article.

**Relevant idea:** Cultural transmission is evaluated by whether an agent improves with an expert present and retains useful performance after the expert leaves, including evaluation on held-out tasks. The paper studies few-shot imitation in a trained-agent setting.

**Demiurge relevance:** A useful evaluation principle for recipe transmission: distinguish immediate assisted performance from later independent reproduction after the teacher is absent.

**Relationship / status:** Adapted evaluation inspiration. Demiurge's language-mediated recipe learning is not the same task or learning method as the paper's few-shot imitation system.

### [SOCIALLEARN24] Language and social learning

**Citation:** Tobias J. Wieczorek, Tatjana Tchumatchenko, Carlos Wert-Carvajal, and Maximilian F. Eggl. “A framework for the emergence and analysis of language in social learning agents.” Nature Communications, 15, Article 7590, 2024.  
**Canonical URL:** https://doi.org/10.1038/s41467-024-51887-5  
**Source type:** Peer-reviewed journal article.

**Relevant idea:** A teacher-student communication setting is used to analyse how messages transmit task-relevant information, how internal/shared abstractions form, and how communication affects task performance.

**Demiurge relevance:** A reference for designing controlled knowledge-transfer experiments and measuring message fidelity, information loss, and recipient performance.

**Relationship / status:** Background and experiment-design reference. The paper's trained neural/RL setup is not equivalent to prompting LLMs with speech and written notes.

### [LLMCULT24] Cultural evolution in LLM populations

**Citation:** Jérémy Perez, Corentin Léger, Marcela Ovando-Tellez, Chris Foulon, Joan Dussauld, Pierre-Yves Oudeyer, and Clément Moulin-Frier. “Cultural evolution in populations of Large Language Models.” arXiv:2403.08882, 2024.  
**Canonical URL:** https://arxiv.org/abs/2403.08882  
**Source type:** Research preprint.

**Relevant idea:** A framework for studying cultural dynamics in populations of LLMs, including population/network structure, personality, and how social information is aggregated and transformed.

**Demiurge relevance:** Directly relevant to multi-Creature social simulation and the possibility that communication changes or distorts knowledge as it spreads.

**Relationship / status:** Background and comparison reference. Treat claims as preprint findings and verify the exact experimental setup before adopting a metric or conclusion.

### [SOCSIM26] Survey of LLM-agent social simulation

**Citation:** Xinyi Mou et al. “From Individual to Society: A Survey on Social Simulation Driven by Large Language Model-based Agents.” ACM Computing Surveys, 2026.  
**Canonical URL:** https://doi.org/10.1145/3800683  
**Related source repository:** https://github.com/FudanDISC/SocialAgent  
**Source type:** Peer-reviewed survey.

**Relevant idea:** Organizes LLM-agent simulation research from individual simulation through scenario simulation to society simulation, and surveys architectures, evaluation methods, datasets, tools, risks, and challenges.

**Demiurge relevance:** A landscape and evaluation reference for positioning Demiurge as an open-ended society simulation rather than a single-agent task benchmark.

**Relationship / status:** Background reference. Use it to identify comparison work and evaluation gaps, not as evidence that a particular Demiurge mechanism works.

## 5. Current research-to-module map

This table records relevance, not a claim that the current main branch implements every cited method.

| Project area / module | Relevant keys | Intended use |
| --- | --- | --- |
| demiurge/world.py and entity state | OOMDP08, AI2THOR17, RDF11 | Entity/type/instance/state separation; identity vs referent; visible state vs objective state. |
| demiurge/kernel.py | OOMDP08, AI2THOR17 | Deterministic world authority, object interaction, visibility and permission checks. |
| demiurge/actions.py | TEXTWORLD18, AI2THOR17 | Model-facing action contract separated from world implementation and entity state. |
| demiurge/rules.py and manufacturing | OOMDP08, VOYAGER24 | Typed outputs, bounded capabilities, reusable production procedures; future procedural-learning tests. |
| demiurge/runtime.py and Dream | GENAG23, VOYAGER24 | Compare experience accumulation, reflection/compaction, persistence and reuse. |
| Social reference and communication experiments | CLARK86, SOCIALLEARN24, CULTTRANS23, LLMCULT24 | Shared reference, repair, message fidelity, delayed independent reproduction, population-level diffusion. |
| Long-run social simulation and evaluation | GENAG23, LLMCULT24, SOCSIM26 | Compare social behaviours, cumulative effects, and evaluation limitations. |

## 6. Evidence and maintenance rules

- **Source evidence:** what the cited work actually studies and reports.
- **Project implementation:** what is present in a specific Demiurge commit or branch.
- **Project test evidence:** what a named test, replay, fixture, or model run demonstrates.
- **Project hypothesis:** what we expect but have not yet tested.

These four categories must not be merged in reports. Offline fixtures establish deterministic engineering properties, not LLM comprehension, learning, culture, or social emergence.

For each new source, add a stable key, complete citation, canonical URL, source type, specific absorbed idea, project adaptation, non-adopted aspects, and validation status. Prefer DOI or publisher pages for published papers, arXiv for preprints, and official project documentation for implementation details. Record access dates for mutable documentation.

## 7. Change history

- 2026-12-04: Initial project-level academic reference and provenance ledger created on main. No AGENTS.md or automated citation gate created.
