#include <espeak-ng/speak_lib.h>
#include <stdio.h>
#include <string.h>

/* stdout is mono PCM. stderr carries the rate and clock positions from this same synthesis. */
static int collect(short *pcm, int count, espeak_EVENT *events) {
    if (pcm && fwrite(pcm, sizeof(short), count, stdout) != (size_t)count)
        return 1;
    for (; events->type != espeakEVENT_LIST_TERMINATED; ++events) {
        if (events->type == espeakEVENT_PHONEME)
            fprintf(stderr, "phone\t%d\t%.*s\n", events->audio_position, 8, events->id.string);
        if (events->type == espeakEVENT_END)
            fprintf(stderr, "phone\t%d\t\n", events->audio_position);
    }
    return 0;
}

int main(void) {
    char text[2048];
    size_t length = fread(text, 1, sizeof(text) - 1, stdin);
    if (!length || !feof(stdin)) return 1;
    text[length] = '\0';
    int rate = espeak_Initialize(AUDIO_OUTPUT_SYNCHRONOUS, 0, NULL,
        espeakINITIALIZE_PHONEME_EVENTS | espeakINITIALIZE_PHONEME_IPA);
    if (rate <= 0 || espeak_SetVoiceByName("ko") != EE_OK) return 2;
    fprintf(stderr, "rate\t%d\n", rate);
    espeak_SetSynthCallback(collect);
    espeak_ERROR status = espeak_Synth(text, length + 1, 0, POS_CHARACTER, 0,
        espeakCHARS_UTF8, NULL, NULL);
    espeak_Terminate();
    return status != EE_OK || ferror(stdout);
}
