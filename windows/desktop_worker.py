"""Use the verified, session-local decoder only in the transcription worker."""
import sys
from transcribe_local import main

if __name__ == '__main__':
    sys.path.insert(0, sys.argv.pop(1))
    main()
