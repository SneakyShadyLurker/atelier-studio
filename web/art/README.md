# Grain artwork masters

Painted source pictures of the creatures in the empty, error and crash states. They are not shipped:
`web/scripts/build-grain-art.ts` turns each into a few thousand coloured dots under
`web/src/assets/grain/`, which `components/GrainArt` draws.

Rebuild everything (needs ImageMagick):

```bash
bash web/scripts/build-grain.sh
```

A new master is one complete subject on a transparent ground, strongly modelled, with a silhouette that
reads at thumbnail size and no shadow, scenery or text.
