# AIL Music training data

Put MIDI files you own or are licensed to use in this directory (.mid or .midi).

The training workflow deliberately does not download copyrighted music or scrape streaming services. It will report waiting_for_dataset and skip training when this folder contains no MIDI files.

## Start training

1. Add a small, properly licensed MIDI dataset to this folder.
2. Commit the files to main.
3. Open Actions, select AIL Music model training, then Run workflow.
4. Download the ail-music-training artifact to inspect the model card and checkpoint.

The first baseline learns symbolic MIDI event sequences on a CPU runner. It is an experiment, not a production text-to-audio model. Audio generation from prompts, stems, and full mix/master are later stages. GitHub-hosted CPU runners are not a substitute for GPU training.
