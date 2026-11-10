import router from '@adonisjs/core/services/router';
import { middleware } from '#start/kernel';
import { signupThrottle } from '#start/limiter';

const UsersController = () =>
  import('#modules/identity/controllers/users_controller');
const SessionController = () =>
  import('#modules/identity/controllers/session_controller');

router
  .group(() => {
    router.post('/users', [UsersController, 'store']).use(signupThrottle);
    router.post('/login', [SessionController, 'store']);
    router.post('/auth/logout', [SessionController, 'destroy']);
    router
      .get('/auth/check', [SessionController, 'show'])
      .use(middleware.auth());
  })
  .prefix('/api');
