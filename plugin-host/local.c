#include <sys/mount.h>
#include <sys/stat.h>
#include <string.h>
#include <stdlib.h>

// Reject network mount points before probing them. The caller walks from
// the filesystem root, checking each component before listing any children.
int local_path(const char *path) {
    struct statfs *mounts;
    int count = getmntinfo_r_np(&mounts, MNT_NOWAIT);
    if (count <= 0) return 0;
    for (int i = 0; i < count; i++) {
        if (!(mounts[i].f_flags & MNT_LOCAL) && !strcasecmp(path, mounts[i].f_mntonname)) {
            free(mounts);
            return 0;
        }
    }
    free(mounts);
    struct stat st;
    struct statfs fs;
    return lstat(path, &st) == 0 && (S_ISDIR(st.st_mode) || S_ISREG(st.st_mode))
        && statfs(path, &fs) == 0 && (fs.f_flags & MNT_LOCAL);
}
