"""Use the verified, session-local decoder only in the transcription worker."""
import sys
from transcribe_local import main

if __name__ == '__main__':
    sys.path[:0] = sys.argv[1:3]
    del sys.argv[1:3]
    main()
