import { Link, useLocation } from 'react-router-dom';

const PostCard = ({ post }) => {
    const location = useLocation();
    const from = location.pathname + location.search;

    return (
        <article className="post-card">
            <Link
                className="post-card__link"
                to={`/post/${post.slug}`}
                state={{ from }}
                aria-label={`Otvoriť článok ${post.title}`}
            >
                <div className="post-card__media">
                    <img
                        className="post-card__image"
                        src={post.image || '/zajo.png'}
                        alt=""
                        loading="lazy"
                        decoding="async"
                    />
                </div>
                <h3 className="post-card__title">{post.title}</h3>
            </Link>
        </article>
    );
};

export default PostCard;
