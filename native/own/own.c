// 拉起 agent 的命令行时，把它和应用的系统权限断开。
//
// macOS 把子进程算在「拉起它的那个应用」头上：应用为了手机遥控拿到了辅助功能和屏幕录制，
// 它拉起来的命令行、命令行再跑的脚本就都有了——agent 写一行 osascript 就能替用户点「允许」。
// 这里声明「以后算它自己的」，再原地换成要跑的程序，进程号、管道、信号都不变。
#include <dlfcn.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <errno.h>
extern char **environ;

int main(int n, char **v) {
  if (n < 2) return 64;
  posix_spawnattr_t a;
  posix_spawnattr_init(&a);
  posix_spawnattr_setflags(&a, POSIX_SPAWN_SETEXEC);
  int (*disclaim)(posix_spawnattr_t *, int) = dlsym(RTLD_DEFAULT, "responsibility_spawnattrs_setdisclaim");
  // 断不开就不跑：宁可这件活做不了，也不带着权限跑
  if (!disclaim || disclaim(&a, 1) != 0) { fputs("own: cannot give up the app's permissions\n", stderr); return 71; }
  int e = posix_spawn(NULL, v[1], NULL, &a, v + 1, environ);
  fprintf(stderr, "own: %s\n", strerror(e));
  return e == ENOENT ? 127 : 126;
}
